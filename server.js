import express from "express";
import http from "http";
import cors from "cors";
import fetch from "node-fetch";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";

dotenv.config();
const { ODDS_API_KEY, WEATHER_API_KEY, PORT = 8080 } = process.env;

const app = express();
app.use(cors());

// ---------- helpers ----------
const NRFI_PATTERNS = [
  /\bnrfi\b/i,
  /no\s*-?\s*run/i,
  /first\s*inning\s*no\s*run/i,
  /1st\s*inning\s*no\s*run/i,
  /no\s*run\s*1(st)?\s*inning/i,
  /0\.5\s*runs\s*1(st)?\s*inning/i,
  /under\s*0\.5\s*1(st)?\s*inning/i,
  /f(\s|\.)?i\s*u\s*0\.5/i
];

function americanToProb(a) {
  a = Number(a);
  if (isNaN(a)) return null;
  return a < 0 ? (-a) / ((-a) + 100) : 100 / (a + 100);
}
function americanToDecimal(a) {
  a = Number(a);
  return a > 0 ? a / 100 + 1 : 100 / (-a) + 1;
}
function removeVig(pA, pB) {
  const s = pA + pB;
  return s > 0 ? [pA / s, pB / s] : [0.5, 0.5];
}
function computeEV(modelProb, americanOdds) {
  const dec = americanToDecimal(americanOdds);
  return modelProb * dec - (1 - modelProb) * 1; // stake=1
}
function looksLikeNrfiMarket(market) {
  const text = `${market.key || ""} ${market.name || ""} ${market.label || ""}`;
  if (NRFI_PATTERNS.some((rx) => rx.test(text))) return true;
  if (Array.isArray(market.outcomes)) {
    const outText = market.outcomes.map((o) => `${o.name || ""} ${o.label || ""}`).join(" ");
    if (NRFI_PATTERNS.some((rx) => rx.test(outText))) return true;
  }
  return false;
}

// quick team -> city guess (simple; you can improve later with stadium map)
function cityGuess(teamName) {
  return String(teamName).split(" ")[0]; // "New York Yankees" -> "New"
}

// ---------- core fetch ----------
async function buildNrfiSnapshot() {
  if (!ODDS_API_KEY) throw new Error("Missing ODDS_API_KEY in .env");
  if (!WEATHER_API_KEY) throw new Error("Missing WEATHER_API_KEY in .env");

  const oddsUrl = `https://api.the-odds-api.com/v4/sports/baseball_mlb/odds?apiKey=${ODDS_API_KEY}&regions=us&markets=h2h,totals&oddsFormat=american`;
  const oResp = await fetch(oddsUrl);
  if (!oResp.ok) {
    const t = await oResp.text();
    throw new Error(`Odds API error: ${oResp.status} ${t}`);
  }
  const games = await oResp.json(); // array

  const results = [];
  for (const game of games) {
    const home = game.home_team;
    const away = game.away_team;
    const start = game.commence_time;

    // Find an NRFI-like market
    let chosenOutcomes = null;
    let bookmakerName = null;

    for (const book of game.bookmakers || []) {
      for (const market of book.markets || []) {
        if (looksLikeNrfiMarket(market)) {
          chosenOutcomes = market.outcomes || null;
          bookmakerName = book.key || book.title || "book";
          break;
        }
      }
      if (chosenOutcomes) break;
    }
    if (!chosenOutcomes) continue;

    // Identify the "No Run" outcome vs the other
    const parsed = chosenOutcomes.map((o) => ({
      name: o.name || o.label || "Outcome",
      american: o.price ?? o.priceAmerican ?? o.american ?? o.odds ?? null
    }));
    const noRun = parsed.find((p) => /no\s*run/i.test(p.name));
    const other = parsed.find((p) => !/no\s*run/i.test(p.name));
    if (!noRun || !noRun.american) continue;

    const pNo = americanToProb(noRun.american);
    const pOther = other && other.american ? americanToProb(other.american) : 1 - pNo;
    const [fairNo, fairOther] = removeVig(pNo, pOther);

    // simple model guess to begin (you can replace later with trained model)
    const modelProbNo = 0.55; // 55% NRFI baseline (tune later!)
    const evNo = computeEV(modelProbNo, noRun.american);
    const isValue = evNo > 0.02; // +2% edge threshold

    // weather: use home city guess (improve with real stadium map later)
    let weather = null;
    try {
      const city = encodeURIComponent(cityGuess(home));
      const wUrl = `https://api.openweathermap.org/data/2.5/weather?q=${city}&appid=${WEATHER_API_KEY}&units=imperial`;
      const w = await (await fetch(wUrl)).json();
      weather = {
        tempF: w?.main?.temp ?? null,
        windMph: w?.wind?.speed ?? null,
        description: w?.weather?.[0]?.description ?? null
      };
    } catch {}

    // logo placeholder (replace later)
    const logoUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(home)}&background=0D1117&color=ffffff&size=128`;

    // YRFI derived from the other outcome if present
    const yrfiAmerican = other?.american ?? null;
    let modelProbYes = 1 - modelProbNo;
    let fairYes = fairOther;
    let impliedYes = pOther;
    let evYes = null;
    if (yrfiAmerican != null) {
      evYes = computeEV(modelProbYes, yrfiAmerican);
    }

    results.push({
      gameId: game.id || `${away}_@_${home}_${start}`,
      awayTeam: away,
      homeTeam: home,
      commence_time: start,
      stadium: null,      // to be filled when you add stadium map
      venueLat: null,
      venueLon: null,
      bookmaker: bookmakerName,
      noRunOutcome: {
        name: noRun.name,
        american: noRun.american,
        impliedProbability: pNo,
        fairProbability: fairNo,
        modelProbability: modelProbNo,
        ev: Number(evNo.toFixed(3)),
        isValue
      },
      yrfiOutcome: yrfiAmerican == null ? null : {
        name: other?.name ?? "Yes Run 1st",
        american: yrfiAmerican,
        impliedProbability: impliedYes,
        fairProbability: fairYes,
        modelProbability: modelProbYes,
        ev: evYes == null ? null : Number(evYes.toFixed(3)),
        isValue: evYes != null ? evYes > 0.02 : false
      },
      weather,
      logoUrl
    });
  }

  // sort value first
  results.sort((a, b) => Number(b.noRunOutcome.isValue) - Number(a.noRunOutcome.isValue));
  return { date: new Date().toISOString(), games: results };
}

// ---------- HTTP + WS server ----------
app.get("/health", (_, res) => res.json({ ok: true, ts: Date.now() }));

let lastSnapshot = null;

// snapshot endpoint (Flutter fallback)
app.get("/api/nrfi", async (req, res) => {
  try {
    if (!lastSnapshot) lastSnapshot = await buildNrfiSnapshot();
    res.json(lastSnapshot);
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
});

// Create HTTP server + attach WebSocket
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

// heartbeats (keep connections alive)
function heartbeat() { this.isAlive = true; }
wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.on("pong", heartbeat);
  // send current snapshot immediately
  if (lastSnapshot) {
    try { ws.send(JSON.stringify({ type: "snapshot", data: lastSnapshot })); } catch {}
  }
});
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  wss.clients.forEach((ws) => {
    if (ws.readyState === 1) ws.send(msg);
  });
}

// poll odds+weather every 30s and broadcast
async function pollAndBroadcast() {
  try {
    const snap = await buildNrfiSnapshot();
    lastSnapshot = snap;
    broadcast({ type: "update", data: snap });
  } catch (e) {
    console.error("[poll] error", e);
  }
}
setInterval(pollAndBroadcast, 30000);
pollAndBroadcast();

server.listen(PORT, () => console.log(`HTTP+WS live on :${PORT} (GET /api/nrfi, WS /ws)`));

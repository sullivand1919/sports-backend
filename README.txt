
SPORTS BACKEND — QUICK START (Windows)

1) Install Node.js (LTS) from https://nodejs.org
   - After install, open Command Prompt and run:  node -v

2) Put your API keys:
   - In this folder, rename  ".env.example"  to  ".env"
   - Edit .env and paste your real keys:
       ODDS_API_KEY=...        (The Odds API)
       WEATHER_API_KEY=...     (OpenWeatherMap)
       PORT=8080
       NODE_ENV=production

3) Install dependencies:
   - In this folder, click the address bar, type:  cmd  and press Enter
   - In the Command Prompt that opens, run:  npm install

4) Start the server:
   - Run:  npm start
     (Leave the window open; to stop, press Ctrl + C)

5) Test in Chrome:
   - Open:  http://localhost:8080/health
     You should see: {"ok":true,...}
   - Data:  http://localhost:8080/api/nrfi
     You should see JSON with games (when available).

6) One-click test:
   - Double-click:  start_backend_test.bat
     It starts the server in a new window and opens /health in Chrome.

Notes:
- If port 8080 is taken, change PORT in .env (e.g., 8081) and restart.
- If /api/nrfi returns empty, it can be timing (no games/markets). Try again later.
- Your keys must be valid; if you see 401/403/429 errors, check your provider dashboard.

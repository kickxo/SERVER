const express = require("express");
const { createServer } = require("http");
const { WebSocketServer } = require("ws");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config();
const Device = require("./models/Device");
const crypto = require("crypto");
const session = require("express-session"); // Step 1
const previews = new Map();


mongoose
  .connect(process.env.MONGO_URI)
  .then(async () => {
    console.log("MongoDB Connected");
    await Device.updateMany({}, { online: false });
  })
  .catch(console.error);

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 8000;

/* ---------------- Security ---------------- */
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.set("trust proxy", 1);

// Global rate limiter
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false
  })
);

// Step 7: Puzzle-specific rate limiter
const puzzleLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5,
  standardHeaders: true,
  legacyHeaders: false
});

// Step 2: Configure sessions
app.use(
  session({
    secret: process.env.SESSION_SECRET || "change-this-secret-in-production",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: false, // Set to true in production when using HTTPS
      sameSite: "lax",
      maxAge: 60 * 60 * 1000 // 1 hour
    }
  })
);

app.use(express.json()); // Required for parsing POST bodies

/* ---------------- IP Protection ---------------- */
const blockedIPs = new Set([]);
const connectionAttempts = new Map();

function getIP(req) {
  return req.socket.remoteAddress || "unknown";
}

app.use((req, res, next) => {
  if (blockedIPs.has(getIP(req))) {
    return res.status(403).send("Access denied");
  }
  next();
});

/* ---------------- Static Files ---------------- */
// ONLY serve the 'public' directory. 'private' is inaccessible statically.
app.use(express.static(path.join(__dirname, "public")));

/* ---------------- Routes ---------------- */
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Step 3: Create verification API
app.post("/api/verify", puzzleLimiter, (req, res) => {
  const answer = req.body?.answer?.trim();
  const SECRET = 'const string list = ("tutak tutak tutiya");';

  if (answer === SECRET) {
    req.session.verified = true;
    return res.json({ success: true });
  }

  return res.status(401).json({ success: false });
});

// Step 4: Protect dashboard route (served from 'private')
app.get("/dashboard", (req, res) => {
  if (!req.session.verified) {
    return res.redirect("/");
  }
  res.sendFile(path.join(__dirname, "private", "dashboard.html"));
});

// Step 5: Protect API (Returns 403 Forbidden, no redirect)
app.get("/api/desktops", async (req, res) => {
  if (!req.session.verified) {
    return res.status(403).json({ error: "Forbidden" });
  }

  try {
    const devices = await Device.find({ online: true }, { deskId: 1, _id: 0 }).lean();
    res.json(devices.map((d) => d.deskId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch desktops" });
  }
});

app.get("/desktop/:id", (req, res) => {
  if (!req.session.verified) {
    return res.redirect("/");
  }
  res.sendFile(path.join(__dirname, "public", "controller.html"));
});

/* ---------------- WebSocket ---------------- */
const wss = new WebSocketServer({ server, maxPayload: 10 * 1024 * 1024 });
const sessions = new Map();

function createDeskId() {
  return `Desk-${Math.floor(100000 + Math.random() * 900000)}`;
}

wss.on("connection", (ws, req) => {
  const ip = getIP(req);
  if (blockedIPs.has(ip)) return ws.close();

  const count = connectionAttempts.get(ip) || 0;
  if (count > 20) return ws.close();
  connectionAttempts.set(ip, count + 1);

  let role = null;
  let deskId = null;

  ws.on("message", async (message, isBinary) => {
    try {
      if (!isBinary) {
        const data = JSON.parse(message.toString());

        if (data.type === "host") {
          role = "host";
          if (data.apiKey) {
            const device = await Device.findOne({ apiKey: data.apiKey });
            if (device) {
              deskId = device.deskId;
              device.online = true;
              device.lastSeen = new Date();
              await device.save();

              const existingSession = sessions.get(deskId);
              if (existingSession) {
                existingSession.viewers.forEach((v) => { try { v.close(); } catch {} });
                if (existingSession.host && existingSession.host !== ws) {
                  existingSession.host.__replaced = true; // Critical fix
                  try { existingSession.host.close(); } catch {}
                }
              }

              sessions.set(deskId, { host: ws, viewers: new Set(), createdAt: Date.now() });
              ws.send(JSON.stringify({ type: "registered", desktopId: deskId, apiKey: device.apiKey }));
              console.log(`[HOST] ${deskId} reconnected from ${ip}`);
              return;
            }
            ws.send(JSON.stringify({ type: "error", message: "Invalid API key" }));
            ws.close();
            return;
          } else {
            let newDeskId;
            while (true) {
              newDeskId = createDeskId();
              if (!(await Device.exists({ deskId: newDeskId }))) break;
            }
            deskId = newDeskId;
            const apiKey = crypto.randomBytes(32).toString("hex");
            await new Device({ deskId, apiKey, online: true, lastSeen: new Date() }).save();
            sessions.set(deskId, { host: ws, viewers: new Set(), createdAt: Date.now() });
            ws.send(JSON.stringify({ type: "registered", desktopId: deskId, apiKey }));
            console.log(`[HOST] ${deskId} registered from ${ip}`);
            return;
          }
        }

        if (data.type === "viewer" || data.type === "controller") {
          const session = sessions.get(data.desktopId);
          if (!session) return ws.send(JSON.stringify({ type: "error", message: "Desktop not found" }));
          role = "viewer";
          deskId = data.desktopId;
          session.viewers.add(ws);
          ws.send(JSON.stringify({ type: "connected", desktopId: deskId }));
          console.log(`[VIEWER] Joined ${deskId} from ${ip}`);
          return;
        }
      }

      // Relay logic (Text & Binary)
      const session = sessions.get(deskId);
      if (!session) return;

      if (role === "host") {
        session.viewers.forEach((v) => { if (v.readyState === v.OPEN) v.send(message, { binary: !isBinary }); });
      } else if (role === "viewer" && session.host?.readyState === session.host.OPEN) {
        session.host.send(message, { binary: !isBinary });
      }
    } catch (err) {
      console.error(err);
    }
  });

  ws.on("close", async () => {
    connectionAttempts.set(ip, Math.max(0, (connectionAttempts.get(ip) || 1) - 1));
    if (!deskId) return;
    const session = sessions.get(deskId);
    if (!session) return;

    if (role === "host") {
      if (ws.__replaced) return; // Critical fix: prevent offline marking on reconnect
      try { await Device.findOneAndUpdate({ deskId }, { online: false, lastSeen: new Date() }); } catch {}
      session.viewers.forEach((v) => { try { v.close(); } catch {} });
      sessions.delete(deskId);
      console.log(`[HOST] ${deskId} removed and set offline`);
    } else if (role === "viewer") {
      session.viewers.delete(ws);
      console.log(`[VIEWER] Left ${deskId}`);
    }
  });
});

// Session Cleanup
setInterval(async () => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > 24 * 60 * 60 * 1000) {
      try {
        try { session.host?.close(); } catch {}
        session.viewers?.forEach((v) => { try { v.close(); } catch {} });
        await Device.findOneAndUpdate({ deskId: id }, { online: false, lastSeen: new Date() });
      } catch (err) { console.error("Cleanup error:", err); }
      sessions.delete(id);
      console.log(`[CLEANUP] Removed ${id}`);
    }
  }
}, 60 * 60 * 1000);



// app.get("/test", (req, res) => {
//   res.send("Server works");
// });


app.get("/preview/:deskId.jpg", (req, res) => {
  const img = previews.get(req.params.deskId);

  if (!img) {
    return res.status(404).end();
  }

  res.set("Content-Type", "image/jpeg");
  res.send(img);
});


server.listen(PORT, () => console.log(`Server running on ${PORT}`));

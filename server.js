import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import passport from 'passport';
import { csrfSync } from 'csrf-sync';
import { configurePassport } from './server/auth.js';
import pool from './server/db.js';
import { canonicalRedirect } from './server/canonical-host.js';
import { scheduleMaintenance } from './server/maintenance.js';
import { scheduleReminders } from './server/reminders.js';

// Route imports
import authRoutes from './server/routes/auth.js';
import teamRoutes from './server/routes/teams.js';
import playerRoutes from './server/routes/players.js';
import gameRoutes from './server/routes/games.js';
import settingsRoutes from './server/routes/settings.js';
import inviteRoutes from './server/routes/invites.js';
import fixtureRoutes from './server/routes/fixtures.js';
import hubRoutes from './server/routes/hub.js';
import guestRoutes from './server/routes/guests.js';
import calendarRoutes from './server/routes/calendar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Trust Railway's proxy so express-rate-limit can read X-Forwarded-For correctly
app.set('trust proxy', 1);

// Send the legacy domain, and www, to the one canonical hostname. This runs
// before everything else so a redirected request costs no session lookup and
// nothing against the rate limit budget.
app.use((req, res, next) => {
    const target = canonicalRedirect(req.method, req.get('host'), req.originalUrl);
    if (target) return res.redirect(301, target);
    next();
});

// Security headers middleware
app.use((req, res, next) => {
    // Content Security Policy
    res.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://*.googleusercontent.com",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "form-action 'self' https://accounts.google.com",
        "base-uri 'self'"
    ].join('; '));

    // Other security headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

    next();
});

// Serve static files and the health check BEFORE the rate limiter and session
// middleware. A cold page load is ~18 asset requests, so counting them against
// the 100-per-15-min budget would lock out coaches sharing a club/school NAT.
// This also skips a session-store DB lookup on every CSS/JS request.
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
}
app.use(express.static(path.join(__dirname, 'public')));

// Health check endpoint for Railway
app.get('/health', (req, res) => {
    res.status(200).send('OK');
});

// Rate limiting middleware
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 requests per windowMs
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests from this IP, please try again later.',
    // /api has its own budget below. Counting those requests here too meant a
    // coach hit whichever ceiling was lower first, and the two limits could
    // not be reasoned about independently.
    skip: (req) => req.path.startsWith('/api/')
});

// Apply rate limiting to all routes
app.use(limiter);

// Rate limiting for API endpoints. A normal session is chatty: page load costs
// a CSRF token, an auth check, settings, teams, players and games, and every
// roster or lineup edit pushes again. 50 per 15 minutes locked coaches out
// mid-game, so this is sized for real use while still stopping a scraper.
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    // Per account once signed in. A sideline of families shares one address on
    // the park's wifi, and often on a phone network too, so counting by address
    // let a busy chat lock out the coach.
    keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many API requests, please try again later.'
});

app.use(express.json({ limit: '100kb' }));

// A missing SESSION_SECRET in production is a silent compromise: the fallback
// below is committed to a public repo, so anyone can forge a session cookie and
// sign in as any coach. Refusing to boot turns that into a loud deploy failure
// instead of a working-looking site. Development still gets the default.
if (!process.env.SESSION_SECRET) {
    if (process.env.NODE_ENV === 'production') {
        console.error('\x1b[31m✖  SESSION_SECRET is not set. Refusing to start in production: the development fallback is public, so session cookies would be forgeable.\x1b[0m');
        process.exit(1);
    }
    console.warn('\x1b[33m⚠  WARNING: SESSION_SECRET is not set. Using the insecure development default.\x1b[0m');
}

// Session middleware (PostgreSQL-backed via connect-pg-simple)
const PgStore = connectPgSimple(session);
app.use(session({
    store: new PgStore({ pool, tableName: 'session' }),
    secret: process.env.SESSION_SECRET || 'dev-secret-change-in-production',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        sameSite: 'lax'
    }
}));

// Passport middleware
configurePassport();
app.use(passport.initialize());
app.use(passport.session());

// Apply API rate limiter to /api/* routes
app.use('/api', apiLimiter);

// CSRF protection
const { csrfSynchronisedProtection, generateToken } = csrfSync({
    getTokenFromRequest: (req) => req.headers['x-csrf-token'],
    ignoredMethods: ['GET', 'HEAD', 'OPTIONS']
});

// Endpoint to get a CSRF token (must be before the protection middleware)
app.get('/api/csrf-token', (req, res) => {
    const token = generateToken(req);
    res.json({ token });
});

// Apply CSRF protection to all state-changing requests (POST, PUT, DELETE, PATCH)
app.use(csrfSynchronisedProtection);

// Mount routes
app.use(authRoutes);
app.use(teamRoutes);
app.use(playerRoutes);
app.use(gameRoutes);
app.use(settingsRoutes);
app.use(inviteRoutes);
app.use(fixtureRoutes);
app.use(hubRoutes);
app.use(guestRoutes);
app.use(calendarRoutes);

// CSRF error handler
app.use((err, req, res, next) => {
    if (err.code === 'EBADCSRFTOKEN' || err.message === 'invalid csrf token') {
        return res.status(403).json({ error: 'Invalid or missing CSRF token' });
    }
    next(err);
});

app.listen(PORT, () => {
    console.log(`Shinguard running on port ${PORT}`);
    console.log(`Open http://localhost:${PORT} in your browser`);
});

// Only with a database to tidy: the e2e server runs without one, and every run
// would log a failed connection.
if (process.env.DATABASE_URL) {
    scheduleMaintenance(pool);
    scheduleReminders();
}

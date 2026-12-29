// @ts-check
import { defineConfig } from '@playwright/test';

const PORT = process.env.PORT || '3000';

export default defineConfig({
    testDir: './tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: process.env.CI ? 1 : undefined,
    reporter: 'list',
    use: {
        baseURL: `http://localhost:${PORT}`,
        trace: 'on-first-retry',
    },
    webServer: {
        command: `PORT=${PORT} npm start`,
        url: `http://localhost:${PORT}`,
        // With no database set, pg falls back to localhost:5432 with no password.
        // A server there asks for one, and each attempt then holds a connection
        // until PostgreSQL times it out: enough to use up all 100 and fail a
        // test:db running beside this. Nothing listens on port 1, so it is
        // refused at once instead.
        env: process.env.DATABASE_URL ? {} : { PGHOST: 'localhost', PGPORT: '1' },
        // Never adopt a server that happens to be on the port already.
        //
        // This repo is worked on in git worktrees, and `npm start` in any of
        // them serves that checkout's dist/ on 3000. Reusing whichever one got
        // there first silently runs the whole suite against another branch's
        // build: the tests pass, and they are testing code that is not the
        // code under review. That is not hypothetical — it hid a roster bug
        // through several rounds of "verification" against a stale server from
        // a different checkout.
        //
        // Starting a fresh server per run costs a second or two and is the
        // only way the result means what it says.
        reuseExistingServer: false,
        timeout: 30000,
    },
    projects: [
        {
            name: 'chromium',
            use: {
                browserName: 'chromium',
                headless: true
            },
        },
    ],
});

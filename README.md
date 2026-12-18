# MinecraftServerWeb
The official Minecraft server website for a wide range of server owners

## Project layout

| Path | Contents |
| --- | --- |
| `server.js` | Express entry point and route registration |
| `src/` | Backend middleware, models, workers and API routes |
| `public/` | HTML pages, CSS, JavaScript, images, vendor assets and search metadata |
| `plugins/CTMCVerify/` | WebBind plugin source and configuration template |
| `docs/` | Player services and performance measurements |
| `deploy/` | Example deployment configuration |
| `scripts/` | Asset generation tools |
| `tests/` | Regression suites, browser checks, preview server and benchmarks |
| `data/` and `uploads/` | Local SQLite files, backups, player data and uploaded avatars. Preserve these during upgrades. |

Run commands from the repository root. Express serves files under `public/` at their original URLs and handles HTML, versioned assets and uploads. Point the reverse proxy at Node. Keep private deployment files in `deploy/local/` and local diagnostics in `.local/`. Both directories are ignored by Git.

## Quick start

Use Node.js 24.22 or later with the built-in SQLite module. Install the locked dependencies with `npm ci`. Copy `.env.example` to `.env` and set a unique `ADMIN_PASSWORD` of at least eight characters before running `npm start`. Open http://localhost:3000. An empty database creates the account `admin`. Existing users keep their names and passwords.

Use a separate random value for each signing key. Generate one value at a time with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep secrets, database files, backups and uploads outside version control. Use HTTPS for public traffic. Review the example server's domains, community links, SEO metadata and download cards before deploying.

## Player services and WebBind

Configure mail in the admin panel before enabling registration. See [Player services](docs/PLAYER_SERVICES.md) for Mail Studio, SMTP, tickets, resource requests and website settings.

Game binding and inventory uploads require the same key in the website and the installed plugin's config.yml. Use 32 random bytes encoded as hex. A nonempty GAME_API_KEY overrides the admin setting. Missing or invalid keys disable plugin authentication. Rotate any old default or short key on both sides. Clients must send X-API-Key in the request header.

Build from plugins/CTMCVerify with JDK 21 and a compatible Spigot 1.21 API at build/spigot-api.jar. Use a clean build/classes directory.

```sh
javac --release 21 -proc:none -encoding UTF-8 -classpath build/spigot-api.jar -d build/classes src/com/ctmc/verify/CTMCVerify.java
jar --create --file build/WebBind.jar -C build/classes . -C src plugin.yml -C src config.yml
```

Install the JAR on the Minecraft server, configure URLs and the key there, then restart the plugin. Use HTTPS between different hosts. Keep deployable keys out of the source template.

## Storage and upgrades

Stop the previous server before upgrading. Save a private copy of data/, uploads/ and .env. Existing SQLite databases at data/ctmc.db migrate on startup. The application defaults to SQLite WAL with full synchronization. Set SQLITE_JOURNAL=DELETE for rollback journaling. Never copy only the main database file from a running server. Run one server process and keep the database on local storage.

Use the admin panel to export or restore a trusted database snapshot. A restore creates a safety copy, checks the candidate and migrates it before replacing the live database. Snapshots contain sensitive account and mail configuration. They exclude avatar uploads, environment variables and data/.secrets. Back up those files separately.

## Performance and deployment

See [Performance measurements](docs/PERFORMANCE.md) for benchmark conditions and results. Deploy the website before WebBind 1.5. This release accepts both legacy JSON and binary inventory batches. WebBind 1.5 requires the new website. Update both sides before rolling back the server. Back up the database before upgrading.

Use a local disk for SQLite. The service checks for expired sessions and verification codes every 15 minutes. LOG_ARCHIVE_DAYS is optional. When configured, records older than that number of days move to login_logs_archive and activity_logs_archive in the same database, in batches of up to 500 per table. The default keeps all history visible. Archives remain in backups.

Restart Node after deploying static changes. The server computes a release hash for JS, CSS and fonts. To update icon coverage, run python scripts/subset-icons.py with FontTools and Brotli installed and commit the generated subsets. Include runtime-generated icon names in the extra list. Keep the original Font Awesome license notices.

An optional [Caddy example](deploy/Caddyfile.example) terminates HTTPS and enables HTTP/2 and HTTP/3. Replace the upstream port if required. A CDN can cache /assets/* on the same domain when honoring Cache-Control and Vary. Exclude HTML, uploads and API paths. Forward Accept-Encoding. Do not expose the repository as a static directory. Status polling now uses a shared 10-second snapshot. Allow outbound access to api.mcstatus.io and api.mcsrvstat.us.

## Verification

Run `npm test` for the regression suite. On Windows with Edge installed, run `node tests/website-browser.cjs` for the editor and download page browser test. Run node tests/performance-regression.cjs --browser for the isolated login, player, admin and status checks.

## License

Project code is licensed under [Apache-2.0](LICENSE). Third-party libraries, fonts and game assets retain their respective licenses.

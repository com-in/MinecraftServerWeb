# MinecraftServerWeb
The official Minecraft server website for a wide range of server owners

## Quick start

Use Node.js 24.22 or later with the built-in SQLite module. Install the locked dependencies with `npm ci`. Copy `.env.example` to `.env` and set a unique `ADMIN_PASSWORD` of at least eight characters before running `npm start`. Open http://localhost:3000. An empty database creates the account `admin`. Existing users keep their names and passwords.

Use a separate random value for each signing key. Generate one value at a time with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep secrets, database files, backups and uploads outside version control. Use HTTPS for public traffic. Review the example server's domains, community links, SEO metadata and download cards before deploying.

## Player services and WebBind

Configure mail in the admin panel before enabling registration. See [Player services](PLAYER_SERVICES.md) for Mail Studio, SMTP, tickets, resource requests and website settings.

Game binding and inventory uploads require the same key in the website and the installed plugin's config.yml. Use 32 random bytes encoded as hex. A nonempty GAME_API_KEY overrides the admin setting. Missing or invalid keys disable plugin authentication. Rotate any old default or short key on both sides. Clients must send X-API-Key in the request header.

Build from plugins/CTMCVerify with JDK 21 and a compatible Spigot 1.21 API at build/spigot-api.jar. Use a clean build/classes directory.

```sh
javac --release 21 -proc:none -encoding UTF-8 -classpath build/spigot-api.jar -d build/classes src/com/ctmc/verify/CTMCVerify.java
jar --create --file build/WebBind.jar -C build/classes . -C src plugin.yml -C src config.yml
```

Install the JAR on the Minecraft server, configure URLs and the key there, then restart the plugin. Use HTTPS between different hosts. Keep deployable keys out of the source template.

## Storage and upgrades

Stop the previous server before upgrading. Save a private copy of data/, uploads/ and .env. Existing SQLite databases at data/ctmc.db migrate on startup. The application uses SQLite rollback journaling with full synchronization. Run one server process and keep the database on local storage.

Use the admin panel to export or restore a trusted database snapshot. A restore creates a safety copy, checks the candidate and migrates it before replacing the live database. Snapshots contain sensitive account and mail configuration. They exclude avatar uploads, environment variables and data/.secrets. Back up those files separately.

## Verification

Run `npm test` for the regression suite. On Windows with Edge installed, run `node tests/website-browser.cjs` for the editor and download page browser test.

## License

Project code is licensed under [Apache-2.0](LICENSE). Third-party libraries, fonts and game assets retain their respective licenses.

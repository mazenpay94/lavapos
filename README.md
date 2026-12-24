# LavaPOS — نقطة البيع

An offline point-of-sale system for small wholesale and retail shops, in Arabic (RTL). It runs on a Windows PC or an Android tablet, stores everything locally in SQLite, and needs no account or activation.

برنامج نقطة بيع عربي مجاني ومفتوح المصدر، يعمل على ويندوز وعلى تاب أندرويد بلا إنترنت، وبيانات المحل تبقى عند صاحبه.

**تنزيل البرنامج الجاهز / Ready-to-install builds:** https://mahal-pos.pages.dev

## Features / الميزات

- Sales by piece or carton — البيع بالقطعة والكارتون
- Two currencies (IQD and USD) with separate customer balances — ذمة دينار وذمة دولار لكل زبون
- Purchases, suppliers, stock, products — المشتريات والموردون والمخزون والمنتجات
- Cash boxes, expenses, commitments, reports — الصناديق والمصاريف والالتزامات والتقارير
- Several devices on one local network — أكثر من جهاز على شبكة المحل
- Daily local backups — نسخ احتياطي يومي على الجهاز

## Layout

| Path | What it is |
|---|---|
| `app/server` | Node.js server, SQLite schema and migrations |
| `app/public` | Browser interface, plain JavaScript with no build step |
| `launcher.js`, `windows/` | Windows launcher and install scripts |
| `android/` | Android wrapper: runs the same server code inside a WebView with SQLite WASM |
| `tools/` | Release packaging (ZIP, EXE installer, signed updates) |
| `tests/` | API tests |

## Run from source

Requires Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

```
LAVA_DATA_DIR=./data LAVA_PORT=8686 LAVA_HOST=127.0.0.1 node app/server/main.js
```

Open http://127.0.0.1:8686 and create the manager account. Then, against a **fresh, empty** data folder:

```
python3 tests/api_cycle.py http://127.0.0.1:8686
```

## Building

- **Windows:** `tools/make_release.sh /path/to/node.exe`. The EXE step needs NSIS 3.11 (`MAKENSIS` and `NSISDIR`).
- **Android:** `android/build.sh`. Needs the Android build tools on `PATH`, plus `android.jar`, `r8.jar` and compiled `stubsrc` in `android/toolchain/`, and these npm packages unpacked as `android/vendor/x/<name>-<version>/package`: `buffer-6.0.3`, `base64-js-1.5.1`, `ieee754-1.2.1`, `path-browserify-1.0.1`, `node-sqlite3-wasm-0.9.0`.

Signing keys are not in this repository. If you publish your own version, use your own keys, replace `app/server/update_public.pem`, and change the update address in `app/server/update_source.json` and `android/web/updater.js`.

## Network use

Shop data never leaves the device. The program contacts the project's website to check for updates, to report once that it was installed, and to send a support message when the user submits one. Update and install requests carry only a copy code and the version number.

## License

[MIT](LICENSE). The Lava Tools and Darazen names and logos are not covered by the license; use your own in modified versions.

Third-party parts keep their own licenses: SheetJS Community Edition ([Apache-2.0](licenses/Apache-2.0.txt)), Lucide icons ([ISC](licenses/Lucide-ISC.txt)), Cairo font ([OFL](app/public/fonts/OFL.txt)).

/**
 * Stage OpenSSL's static crypto library for the SQLCipher build.
 *
 * Why this exists: libsqlite3-sys links SQLCipher against OpenSSL by emitting a
 * plain `libcrypto` link directive, and the ShiningLight OpenSSL distribution
 * names its import library `libcrypto.lib` and its *static* library
 * `libcrypto_static.lib`. Left alone, the linker picks the import library and
 * the built StockPulse.exe then needs libcrypto-4-x64.dll beside it on every
 * shop computer.
 *
 * On MSVC the `dylib=` / `static=` distinction is advisory — the linker simply
 * resolves `libcrypto.lib`. So we stage a directory containing the static
 * library under that name and point OPENSSL_LIB_DIR at it, which makes the
 * shipped executable self-contained.
 *
 * Runs automatically after `pnpm install`. Safe to re-run.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");
const stageDir = join(projectRoot, "src-tauri", ".openssl-static");

if (process.platform !== "win32") {
  console.log("[openssl] Not Windows — nothing to stage.");
  process.exit(0);
}

const opensslDir =
  process.env.OPENSSL_DIR ??
  ["C:/Program Files/OpenSSL-Win64", "C:/OpenSSL-Win64"].find((p) => existsSync(p));

if (!opensslDir) {
  console.warn(
    "\n[openssl] Could not find an OpenSSL installation.\n" +
      "          Install it with:  winget install ShiningLight.OpenSSL.Dev\n" +
      "          or set OPENSSL_DIR to your install location, then re-run:\n" +
      "          pnpm setup:openssl\n",
  );
  // Don't fail the install — the frontend still works; only the Rust build needs this.
  process.exit(0);
}

// The MD folder matches the dynamic CRT that the Rust MSVC toolchain uses.
const source = join(opensslDir, "lib", "VC", "x64", "MD", "libcrypto_static.lib");

if (!existsSync(source)) {
  console.warn(
    `\n[openssl] Found OpenSSL at ${opensslDir} but no static library at:\n` +
      `          ${source}\n` +
      "          Install the *Dev* package (not 'Light'), which ships static libraries.\n",
  );
  process.exit(0);
}

mkdirSync(stageDir, { recursive: true });
const dest = join(stageDir, "libcrypto.lib");

// Skip the 58 MB copy when it is already in place and current.
if (existsSync(dest) && statSync(dest).size === statSync(source).size) {
  console.log("[openssl] Static libcrypto already staged.");
  process.exit(0);
}

copyFileSync(source, dest);
console.log(`[openssl] Staged static libcrypto -> ${dest}`);

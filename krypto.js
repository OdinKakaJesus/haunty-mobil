/* Verschlüsselung zwischen PC und iPhone. Läuft unverändert in Node (tools/mobil-sync.js) und im Browser.
   Alles, was auf GitHub liegt, geht hier durch: gepackt (gzip), dann AES-256-GCM. Der Schlüssel entsteht aus einem Code,
   den der PC einmal würfelt und der auf dem iPhone einmal eingetippt wird, er verlässt die beiden Geräte nie.
   Aufbau einer Datei: 12 Byte Zufall (IV), dann Geheimtext, das Ganze als Base64-Text. Text statt Bytes, weil GitHub kleine
   Binärdateien beim Abruf als „raw“ für UTF-16 halten kann und umschreibt (2026-12-19 beobachtet). „art“ (paket, aenderung) ist mitgeprüft, damit sich das eine
   nicht als das andere unterschieben lässt. */
(function (root) {
  "use strict";
  // Ohne I, L, O, U: lässt sich fehlerfrei abtippen. 24 Zeichen zu 5 Bit = 120 Bit Zufall, Raten ist damit aussichtslos.
  const ABC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", LEN = 24;
  const subtle = () => root.crypto.subtle;

  function makeCode() {
    const b = root.crypto.getRandomValues(new Uint8Array(LEN));
    return Array.from(b, x => ABC[x & 31]).join("").replace(/(.{4})(?=.)/g, "$1-");
  }
  /** Eingetipptes → nur die Zeichen des Schlüssels: Das iPhone macht aus Strichen gern andere Striche, darum fällt alles außer
      Buchstaben und Ziffern weg. Verwechslungen (O, I, L, U) sind korrigiert, die gibt es im Schlüssel nicht. */
  const codeChars = s => String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1").replace(/U/g, "V");
  const cleanCode = s => { const c = codeChars(s); return c.length === LEN ? c : null; };
  /** Was an der Eingabe nicht stimmt, "" wenn die Länge passt. */
  function codeProblem(s) {
    const n = codeChars(s).length;
    if (/^\s*(github_pat_|gh[a-z]_)/i.test(s)) return "Das ist der GitHub-Zugang, er gehört in das Feld darüber.";
    return n === LEN ? "" : !n ? "Tippe den Schlüssel vom PC ein." : "Der Schlüssel hat " + LEN + " Zeichen ohne die Striche, eingegeben sind " + n + ".";
  }
  async function keyFrom(code) {
    const c = cleanCode(code);
    if (!c) throw new Error(codeProblem(code));
    const raw = await subtle().importKey("raw", new TextEncoder().encode(c), "HKDF", false, ["deriveKey"]);
    return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("haunty-mobil-1") },
      raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  const params = (iv, art) => ({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode("haunty-" + art + "-1") });

  async function seal(key, obj, art) {
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const zip = await pipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream("gzip"));
    const box = new Uint8Array(await subtle().encrypt(params(iv, art), key, zip));
    const out = new Uint8Array(12 + box.length);
    out.set(iv); out.set(box, 12);
    return b64(out);
  }
  async function open(key, text, art) {
    let b, zip;
    try { b = Uint8Array.from(atob(text.trim()), c => c.charCodeAt(0)); zip = await subtle().decrypt(params(b.slice(0, 12), art), key, b.slice(12)); }
    catch (e) { throw new Error("Der Schlüssel passt nicht zu diesem Paket."); }
    return JSON.parse(new TextDecoder().decode(await pipe(zip, new DecompressionStream("gzip"))));
  }
  /** Bytes → Base64. In Stücken, sonst sprengt es den Aufruf. */
  function b64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  const api = { LEN, makeCode, codeChars, cleanCode, codeProblem, keyFrom, seal, open };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HauntyKrypto = api;
})(typeof window !== "undefined" ? window : globalThis);

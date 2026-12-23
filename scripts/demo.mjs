// SawerAman testnet demo: fund accounts, deploy escrow, run a full tip lifecycle.
// Secrets live OUTSIDE the repo in ~/.saweraman/keys.json (mode 600).
import * as StellarSdk from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const PASS = StellarSdk.Networks.TESTNET;
const rpc = new StellarSdk.rpc.Server(RPC);
const horizon = new StellarSdk.Horizon.Server(HORIZON);
const KEYDIR = join(homedir(), ".saweraman");
const KEYFILE = join(KEYDIR, "keys.json");

function loadKeys() {
  if (existsSync(KEYFILE)) return JSON.parse(readFileSync(KEYFILE, "utf8"));
  mkdirSync(KEYDIR, { recursive: true });
  const keys = {};
  for (const role of ["agent", "fan", "creator"]) keys[role] = StellarSdk.Keypair.random().secret();
  writeFileSync(KEYFILE, JSON.stringify(keys, null, 2));
  chmodSync(KEYFILE, 0o600);
  return keys;
}
const keys = loadKeys();
const kp = Object.fromEntries(Object.entries(keys).map(([r, s]) => [r, StellarSdk.Keypair.fromSecret(s)]));

async function fund(pub) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
  if (!r.ok && r.status !== 400) throw new Error("friendbot " + r.status);
}
async function send(tx, signers) {
  const prepared = await rpc.prepareTransaction(tx);
  for (const s of signers) prepared.sign(s);
  const res = await rpc.sendTransaction(prepared);
  if (res.status === "ERROR") throw new Error("send error " + JSON.stringify(res.errorResult));
  let got;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    got = await rpc.getTransaction(res.hash);
    if (got.status !== "NOT_FOUND") break;
  }
  if (got.status !== "SUCCESS") throw new Error("tx failed " + res.hash + " " + got.status);
  return { hash: res.hash, returnValue: got.returnValue };
}
async function invoke(contractId, method, args, signer) {
  const src = await rpc.getAccount(signer.publicKey());
  const tx = new StellarSdk.TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(new StellarSdk.Contract(contractId).call(method, ...args))
    .setTimeout(120).build();
  return send(tx, [signer]);
}
const addr = (pub) => StellarSdk.Address.fromString(pub).toScVal();
const i128 = (n) => StellarSdk.nativeToScVal(BigInt(n), { type: "i128" });
const u64 = (n) => StellarSdk.nativeToScVal(BigInt(n), { type: "u64" });

async function main() {
  for (const r of ["agent", "fan", "creator"]) { await fund(kp[r].publicKey()); console.log(r, kp[r].publicKey()); }
  const wasm = readFileSync(new URL("../contracts/escrow/target/wasm32-unknown-unknown/release/sawer_escrow.wasm", import.meta.url));
  // upload wasm
  let src = await rpc.getAccount(kp.agent.publicKey());
  let tx = new StellarSdk.TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(StellarSdk.Operation.uploadContractWasm({ wasm })).setTimeout(120).build();
  const up = await send(tx, [kp.agent]);
  const wasmHash = StellarSdk.scValToNative(up.returnValue);
  console.log("wasm upload tx", up.hash);
  // deploy
  src = await rpc.getAccount(kp.agent.publicKey());
  tx = new StellarSdk.TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(StellarSdk.Operation.createCustomContract({
      address: StellarSdk.Address.fromString(kp.agent.publicKey()),
      wasmHash, salt: randomBytes(32),
    })).setTimeout(120).build();
  const dep = await send(tx, [kp.agent]);
  const contractId = StellarSdk.Address.fromScVal(dep.returnValue).toString();
  console.log("deploy tx", dep.hash, "\nCONTRACT", contractId);
  // native XLM SAC on testnet
  const xlmSac = StellarSdk.Asset.native().contractId(PASS);
  console.log("XLM SAC", xlmSac);
  let r = await invoke(contractId, "init", [addr(kp.agent.publicKey()), addr(xlmSac)], kp.agent);
  console.log("init tx", r.hash);
  // fan creates a 25 XLM tip; delivery code known to creator
  const code = "video-request-delivered-" + randomBytes(4).toString("hex");
  const proofHash = createHash("sha256").update(code).digest();
  r = await invoke(contractId, "create_tip", [
    addr(kp.fan.publicKey()), addr(kp.creator.publicKey()), i128(250_000_000),
    StellarSdk.nativeToScVal(proofHash, { type: "bytes" }), u64(3600),
  ], kp.fan);
  const tipId = StellarSdk.scValToNative(r.returnValue);
  console.log("create_tip tx", r.hash, "tip id", tipId.toString(), "delivery code", code);
  const bal = async (pub) => (await horizon.loadAccount(pub)).balances.find((b) => b.asset_type === "native").balance;
  console.log("creator balance before claim", await bal(kp.creator.publicKey()));
  r = await invoke(contractId, "claim", [u64(tipId),
    StellarSdk.nativeToScVal(Buffer.from(code), { type: "bytes" })], kp.creator);
  console.log("claim tx", r.hash);
  console.log("creator balance after claim", await bal(kp.creator.publicKey()));
  // second tip released by agent attestation
  const code2 = createHash("sha256").update("unused").digest();
  r = await invoke(contractId, "create_tip", [
    addr(kp.fan.publicKey()), addr(kp.creator.publicKey()), i128(100_000_000),
    StellarSdk.nativeToScVal(code2, { type: "bytes" }), u64(3600),
  ], kp.fan);
  const tip2 = StellarSdk.scValToNative(r.returnValue);
  console.log("create_tip2 tx", r.hash, "tip id", tip2.toString());
  r = await invoke(contractId, "agent_release", [u64(tip2)], kp.agent);
  console.log("agent_release tx", r.hash);
  console.log("creator balance final", await bal(kp.creator.publicKey()));
  writeFileSync(new URL("../deployment.json", import.meta.url), JSON.stringify({
    network: "testnet", contractId, xlmSac,
    agent: kp.agent.publicKey(), fan: kp.fan.publicKey(), creator: kp.creator.publicKey(),
  }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });

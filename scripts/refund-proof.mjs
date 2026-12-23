// Refund path proof: short-TTL tip, wait past deadline, fan refunds.
import * as StellarSdk from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const PASS = StellarSdk.Networks.TESTNET;
const rpc = new StellarSdk.rpc.Server("https://soroban-testnet.stellar.org");
const keys = JSON.parse(readFileSync(join(homedir(), ".saweraman/keys.json"), "utf8"));
const fan = StellarSdk.Keypair.fromSecret(keys.fan);
const creator = StellarSdk.Keypair.fromSecret(keys.creator);
const { contractId } = JSON.parse(readFileSync(new URL("../deployment.json", import.meta.url), "utf8"));
async function invoke(method, args, signer) {
  const src = await rpc.getAccount(signer.publicKey());
  const tx = new StellarSdk.TransactionBuilder(src, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(new StellarSdk.Contract(contractId).call(method, ...args)).setTimeout(120).build();
  const prepared = await rpc.prepareTransaction(tx); prepared.sign(signer);
  const res = await rpc.sendTransaction(prepared);
  let got; for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 2000)); got = await rpc.getTransaction(res.hash); if (got.status !== "NOT_FOUND") break; }
  if (got.status !== "SUCCESS") throw new Error(method + " " + got.status);
  return { hash: res.hash, returnValue: got.returnValue };
}
const addr = p => StellarSdk.Address.fromString(p).toScVal();
const hash = createHash("sha256").update("never-delivered").digest();
let r = await invoke("create_tip", [addr(fan.publicKey()), addr(creator.publicKey()),
  StellarSdk.nativeToScVal(10_000_000n, { type: "i128" }),
  StellarSdk.nativeToScVal(hash, { type: "bytes" }),
  StellarSdk.nativeToScVal(5n, { type: "u64" })], fan);
const id = StellarSdk.scValToNative(r.returnValue);
console.log("create_tip(short ttl) tx", r.hash, "id", id.toString());
console.log("waiting 15s past deadline..."); await new Promise(r => setTimeout(r, 15000));
r = await invoke("refund", [StellarSdk.nativeToScVal(id, { type: "u64" })], fan);
console.log("refund tx", r.hash);
r = await invoke("count", [], fan);
console.log("total tips on contract", StellarSdk.scValToNative(r.returnValue).toString());

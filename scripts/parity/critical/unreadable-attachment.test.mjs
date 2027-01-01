import assert from "node:assert/strict";
import { Delivery } from "../../../web/packages/web/transport/delivery.mjs";
import { identity } from "../../../web/packages/web/sealed/suite.mjs";
import { client } from "../../../scripts/engine-client/webgl/client.mjs";
import { outcomeOf } from "../../../web/packages/web/src/transport.js";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";

test("a failed second read preserves the attachment without scheduling a retry", async () => {
	const blob = new Blob(
		[
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
				"base64",
			),
		],
		{ type: "image/png" },
	);
	const name = "capture.png";
	async function fresh() {
		const pair = await crypto.subtle.generateKey("Ed25519", false, [
			"sign",
			"verify",
		]);
		const seed = () => crypto.getRandomValues(new Uint8Array(32));
		return identity(
			seed(),
			pair.privateKey,
			new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
			seed(),
		);
	}
	const host = await fresh();
	const pin = {
		channel: new Uint8Array(16),
		hostSigning: host.publicKey,
		hostReceiving: host.receivingPublicKey,
	};
	const manifest = {
		id: "20270101T020000Z-abcd",
		text: "test",
		attachments: [{ name, size: blob.size, contentType: blob.type }],
	};
	const journal = {
		channel: "test",
		entries: [],
		rows: [{ manifest, pending: true, files: [[name, blob]] }],
	};
	let reads = 0,
		requests = 0,
		saves = 0,
		row,
		delivery,
		answer;
	const read = blob.arrayBuffer.bind(blob);
	blob.arrayBuffer = async () => {
		if (++reads === 2)
			throw new DOMException("Unavailable", "NotReadableError");
		return read();
	};
	const device = await fresh();
	const api = client({
		outcomeOf,
		media: { voice_cancel() {}, video_cancel() {}, preview_close() {} },
		channelStore: () => ({
			async get(k) {
				if (k === "journal") return journal;
			},
			async del() {},
			async put(k, v) {
				if (k === "journal") row = structuredClone(v.rows[0]);
			},
		}),
		sealedTransport: () => ({
			connect: (receive) => receive({ pairing: "paired", deviceID: "test" }),
			async send(m, files) {
				delivery = new Delivery(
					{
						device,
						pin,
						maxFileBytes: 40000000,
						store: {
							get() {},
							put() {
								saves++;
							},
							del() {},
						},
						request() {
							requests++;
							throw Error();
						},
					},
					m,
					files,
				);
				answer = await delivery.run();

				return answer;
			},
		}),
	});
	try {
		assert.equal(api.open(crypto.randomUUID(), "https://127.0.0.1"), 1);
		let state;
		for (let i = 0; i < 200 && !state; i++) {
			await wait(5);
			for (let e; (e = api.poll()); ) {
				assert.notEqual(e.type, "error");
				if (
					e.type === "task" &&
					(e.notice === "retrying" || e.state === "failed")
				)
					state = e.state;
			}
		}
		assert.ok(state);
		const sealed = !!delivery.job.parts[0]?.ciphertext;
		assert.ok(delivery.job.identity);
		assert.equal(reads, 2);
		assert.equal(sealed, false);
		assert.equal(requests + saves, 0);
		assert.equal(row.files[0][1].size, blob.size);

		assert.deepEqual(answer, {
			refused: "invalidMedia",
			code: "invalid_media",
			retryAt: undefined,
		});
		assert.equal(row.failure, "invalidMedia");
		assert.ok(state === "failed" && row.pending === false && !row.retryAt);
	} finally {
		api.close();
	}
});

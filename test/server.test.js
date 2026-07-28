const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const app = require("../src/server");

function withServer(fn) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, async () => {
      const { port } = server.address();
      try {
        await fn(port);
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        server.close();
      }
    });
  });
}

test("GET /health returns ok", async () => {
  await withServer((port) => new Promise((resolve, reject) => {
    http.get(`http://localhost:${port}/health`, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          const body = JSON.parse(data);
          assert.strictEqual(body.status, "ok");
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    }).on("error", reject);
  }));
});

test("POST /query without a query returns 400", async () => {
  await withServer((port) => new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "localhost", port, path: "/query", method: "POST", headers: { "Content-Type": "application/json" } },
      (res) => {
        assert.strictEqual(res.statusCode, 400);
        resolve();
      }
    );
    req.on("error", reject);
    req.end(JSON.stringify({}));
  }));
});

const path = require("node:path");
const fs = require("node:fs");
var http = require('node:http');
const { minify } = require("./methods")

let serverStarted = false;
let address = {
    base: "",
    media: ""
};
async function editorMinifier(context) {
    try {
        console.warn("Starting minification...");

        const monacoRoot = path.join(context.extensionPath, "media", "monaco");

        const files = [monacoRoot];

        while (files.length > 0) {
            const filePath = files.shift();

            const stat = fs.statSync(filePath);

            if (stat.isDirectory()) {
                const children = fs.readdirSync(filePath);
                for (const child of children) {
                    files.push(path.join(filePath, child));
                }
                continue;
            }

            const ext = path.extname(filePath).replace(".", "");

            if (ext === "js" || ext === "css") {
                const content = fs.readFileSync(filePath, "utf8");

                const min = await minify(ext, content);

                fs.writeFileSync(filePath, min, "utf8");
            }
        }

        console.warn("Finished minifying editor");

    } catch (e) {
        console.error(e);
    }
}


function startMonacoServer(context, db) {
    return new Promise((resolve, reject) => {
        try {
            if (serverStarted) {
                resolve(address);
                return;
            }

            serverStarted = true;

            const monacoRoot = path.join(context.extensionPath);

            const mime = {
                ".js": "application/javascript",
                ".mjs": "application/javascript",
                ".css": "text/css",
                ".html": "text/html",
                ".json": "application/json",
                ".png": "image/png",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".svg": "image/svg+xml",
                ".ttf": "font/ttf",
                ".woff": "font/woff",
                ".woff2": "font/woff2"
            };


            const server = http.createServer(async (req, res) => {
                try {
                    const pathname = decodeURIComponent(
                        new URL(req.url, "http://localhost").pathname
                    );

                    const filePath = path.normalize(path.join(monacoRoot, pathname));

                    // SECURITY: prevent path traversal
                    if (!filePath.startsWith(monacoRoot)) {
                        res.writeHead(403);
                        return res.end("Forbidden");
                    }

                    let stat;
                    try {
                        stat = fs.statSync(filePath);
                    } catch {
                        res.writeHead(404);
                        return res.end("Not Found");
                    }

                    if (!stat.isFile()) {
                        res.writeHead(404);
                        return res.end("Not Found");
                    }

                    const ext = path.extname(filePath);
                    const fileSize = stat.size;
                    const range = req.headers.range;
                    if (!mime[ext])
                        console.err("ext could not be found", ext, filePath, req.url, pathname)

                    const headers = {
                        "Content-Type": mime[ext] || "application/octet-stream",
                        "Accept-Ranges": "bytes",
                        "Access-Control-Allow-Origin": "*",
                        "Cache-Control": "public, max-age=31536000, immutable"
                    };

                    if (filePath.includes("app_js.js") || filePath.includes("app_styles.css"))
                        delete headers["Cache-Control"]

                    // =========================
                    // RANGE SUPPORT (IMPORTANT)
                    // =========================
                    if (range) {
                        const parts = range.replace(/bytes=/, "").split("-");
                        const start = parseInt(parts[0], 10);
                        const end = parts[1]
                            ? parseInt(parts[1], 10)
                            : fileSize - 1;

                        const chunkSize = end - start + 1;

                        headers["Content-Range"] = `bytes ${start}-${end}/${fileSize}`;
                        headers["Content-Length"] = chunkSize;



                        res.writeHead(206, headers);

                        const stream = fs.createReadStream(filePath, {
                            start,
                            end,
                            encoding: "utf8",
                            highWaterMark: 1024
                        });

                        stream.on("error", (err) => {
                            console.error("Stream error:", err);
                            if (!res.headersSent) {
                                res.writeHead(500);
                            }
                            res.end();
                        });

                        res.on("close", () => {
                            stream.destroy();
                        });

                        return stream.pipe(res);
                    }

                    // =========================
                    // NORMAL FILE RESPONSE
                    // =========================
                    headers["Content-Length"] = fileSize;

                    res.writeHead(200, headers);

                    const stream = fs.createReadStream(filePath, {
                        encoding: "utf8",
                        highWaterMark: 1024
                    });

                    stream.on("error", (err) => {
                        console.error("Stream error:", err);
                        if (!res.headersSent) {
                            res.writeHead(500);
                        }
                        res.end();
                    });

                    res.on("close", () => {
                        stream.destroy();
                    });


                    stream.pipe(res);

                } catch (err) {
                    console.error(err);
                    res.writeHead(500);
                    res.end("Server Error");
                }
            });


            function start() {

                server.listen(0, "0.0.0.0", () => {
                    const port = server.address().port;
                    db.port = port;
                    db.saveChanges();

                    // IMPORTANT: prevent timeouts on large files
                    server.keepAliveTimeout = 300000;
                    server.headersTimeout = 300000;
                    server.timeout = 0;
                    server.maxHeadersCount = 0;

                    address = {
                        base: `http://localhost:${port}`,
                        media: `http://localhost:${port}/media`
                    };

                    console.log("Monaco server:", address);

                    resolve(address);
                });
            }

            let con = (err) => {
                if (err?.code === "EADDRINUSE" || err.code === 'EACCES') {
                    console.log("Port busy, trying next...");
                    db.port = 0;
                    start();
                } else {
                    console.error("server error", err);
                    resolve(address);

                }
            }
            server.addListener("error", con);
            server.on("error", con);
            server.on("checkExpectation", con);
            server.on("clientError", con);
            start();
        } catch (e) {
            console.error(e);
            reject(e);
        }
    });
}

module.exports = {
    startMonacoServer,
    editorMinifier
};
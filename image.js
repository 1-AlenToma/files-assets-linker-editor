const path = require("path");
const fs = require("fs");
var https = require('https');
const { join, joinUrl, isUrl } = require("./pathsHandler");

function fileToBase64(filePath) {
    const ext = path.extname(filePath).slice(1); // png, jpg, etc
    const mime = `image/${ext === "jpg" ? "jpeg" : ext}`;

    const buffer = fs.readFileSync(filePath);
    const base64 = buffer.toString("base64");

    return `data:${mime};base64,${base64}`;
}

function urlToBase64(url) {
    return new Promise((resolve, reject) => {
        https.get(url, (res) => {
            const chunks = [];

            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => {
                const buffer = Buffer.concat(chunks);
                const mime = res.headers["content-type"] || "image/png";
                const base64 = buffer.toString("base64");

                resolve(`data:${mime};base64,${base64}`);
            });
        }).on("error", reject);
    });
}

async function toBase64(file, root) {
    console.info(file, "toBase64")
    if (isUrl(file)) {
        return await urlToBase64(file);
    } else {
        const filePath = join(root, file);
        console.info("FullPath", filePath);
        return fileToBase64(filePath);
    }
}

module.exports = {
    toBase64
}
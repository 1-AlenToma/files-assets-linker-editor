const path = require('path');

function join(...args) {
    let paths = [];

    for (let arg of args) {

        if (path.isAbsolute(arg)) {
            paths = [arg]; // reset
        } else {
            paths.push(arg);
        }
    }

    return path.join(...paths);
}

const joinUrl = (base, ...args) => {
    try {
        args.forEach(x => {
            if (!base.endsWith("/"))
                base += "/";
            if (x.startsWith("/"))
                x = x.substring(0, x.length - 1);
            base += x;
        })

        return base;
    } catch (e) {
        console.error(e, "value:", base, "args:", ...args);
        throw e;
    }
}

function isUrl(input) {
    try {
        const url = new URL(input);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

module.exports = {
    join,
    joinUrl,
    isUrl
};
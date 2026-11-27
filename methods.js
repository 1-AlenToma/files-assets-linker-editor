const esbuild = require("esbuild");
const { minify: minifyHtml } = require("html-minifier-terser");
const { transform } = require("lightningcss");
const fs = require('fs');
const path = require('path');
const beautifyLib = require("js-beautify");
const vscode = require('vscode');
const CleanCSS = require('clean-css');
const { join, joinUrl } = require("./pathsHandler")
const { toBase64 } = require("./image");
const SqlFormatter = require("sql-formatter");

const configFileName = "file-assets-linker.json";


function ensureDir(filePath) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function beautify(type, content, options = {}) {
    try {
        const defaultOptions = {
            indent_size: 4,
            space_in_empty_paren: true,
            ...options
        };

        switch (type) {
            case "js":
            case "javascript":
                return beautifyLib.js(content, defaultOptions);
            case "html":
                return beautifyLib.html(content, defaultOptions);
            case "css":
                return beautifyLib.css(content, defaultOptions);
            case "json":
                return beautifyLib.js(content, {
                    ...defaultOptions,
                    brace_style: "expand"
                });
            case "sql":
            case "mysql":
            case "postgresql":
            case "sqlite":
            case "tsql":
            case "plsql":
                return SqlFormatter.format(content, {
                    language: type
                });

            default:
                throw new Error(`Unsupported beautify type: ${type}`);
        }
    } catch (e) {
        console.error("beautify error", e);
        return content
    }

}


/**
 * Minify JS, CSS, or HTML content
 */
async function minify(type, content) {
    switch (type) {
        case "js": {
            const result = await esbuild.transform(content, {
                minify: true,
                loader: "js"
            });
            return result.code;
        }

        case "css": {
            var output = await new CleanCSS({
                properties: {
                    backgroundClipMerging: true, // controls background-clip merging into shorthand
                    backgroundOriginMerging: true, // controls background-origin merging into shorthand
                    backgroundSizeMerging: true, // controls background-size merging into shorthand
                    colors: true, // controls color optimizations
                    ieBangHack: false, // controls keeping IE bang hack
                    ieFilters: false, // controls keeping IE `filter` / `-ms-filter`
                    iePrefixHack: false, // controls keeping IE prefix hack
                    ieSuffixHack: false, // controls keeping IE suffix hack
                    merging: true, // controls property merging based on understandability
                    shorterLengthUnits: false, // controls shortening pixel units into `pc`, `pt`, or `in` units
                    spaceAfterClosingBrace: true, // controls keeping space after closing brace - `url() no-repeat` into `url()no-repeat`
                    urlQuotes: true, // controls keeping quoting inside `url()`
                    zeroUnits: true // controls removal of units `0` value

                }
            }).minify(content);
            return output.styles;

        }

        case "html": {
            return await minifyHtml(content, {
                collapseWhitespace: true,
                removeComments: true,
                removeRedundantAttributes: true,
                minifyCSS: true,
                minifyJS: true
            });
        }

        case "json":
            return JSON.stringify(JSON.parse(content));
        case "sql":
        case "mysql":
        case "postgresql":
        case "sqlite":
        case "tsql":
        case "plsql":
            return content
                .replace(/--.*$/gm, "")       // remove line comments
                .replace(/\/\*[\s\S]*?\*\//g, "") // remove block comments
                .replace(/\s+/g, " ")
                .trim();

        default:
            return content;
    }
}

const pathId = (path) => {
    let id = 0;
    for (let i = 0; i < path.length; i++)
        id += path.charCodeAt(i);
    return id;
}

const cleanConfig = (config, root) => {
    let orgConfig;
    try {
        console.info("Clean config for", root)
        const configPath = join(root, configFileName);
        orgConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        if (!Array.isArray(orgConfig))
            orgConfig = [orgConfig];
        if (!Array.isArray(config))
            config = [config];
        let cnf = [];
        for (let c of config) {
            let item = { ...c, assets: [] };
            if (item.groupId != undefined)
                delete item.groupId;
            if (item.dirName)
                delete item.dirName;
            if (!item.keys) {
                item.keys = [];
            }
            cnf.push(item);
            for (let asset of c.assets.filter(x => x.configFile != true)) {
                let _as = { ...asset };
                if (_as.groupId != undefined)
                    delete _as.groupId;
                if (_as.id != undefined) {
                    let oc = orgConfig.find(x => x.assets.some(s => pathId(join(root, s.path)) == asset.id));
                    let os = oc.assets.find(s => pathId(join(root, s.path)) == asset.id);
                    delete _as.fileName;
                    delete _as.dirName;
                    delete _as.cleanName;
                    delete _as.id;
                    delete _as.ext;
                    delete _as.nExt;
                    _as.path = os.path;
                }

                item.assets.push(_as);
            }
        }
        fs.writeFileSync(configPath, JSON.stringify(cnf, undefined, 4), "utf8");
        return cnf;
    } catch (e) {
        console.error(e, "orgConfig:", orgConfig, "config", config);
    }
}

const cleanFileName = (name) => {
    return name.replace(/[^\w]|\d/gi, "");
}

let norExt = (ext) => {
    if (["sql", "mysql", "postgresql", "sqlite", "tsql", "plsql"].includes(ext.toLowerCase())) return "sql";
    return ext;
}

const getAssets = (root) => {
    try {
        const configPath = join(root, configFileName);
        if (!fs.existsSync(configPath))
            throw "asset dose not exist"
        let config = cleanConfig(JSON.parse(fs.readFileSync(configPath, 'utf8')), root);
        if (!Array.isArray(config)) {
            config = [config]
        }
        let i = 0;
        let changed = false;
        let foundConfig = config.some(x => x.assets?.some(s => s.path.includes(configFileName)));

        for (let c of config) {
            if (!c.globalVar || c.globalVar.trim().length <= 1) {
                c.globalVar = "AssetsLinkEditor";
                changed = true;
            }
            if (c.output)
                c.dirName = path.dirname(join(root, c.output));
            c.groupId = i++;
            if (!foundConfig) {
                c.assets.push({
                    path: join(path.dirname(join(root, configFileName)), configFileName),
                    name: configFileName,
                    inbuild: false,
                    configFile: true
                });

            }
            for (let asset of c.assets) {
                const fullPath = asset.path.includes("files-assets-linker-editor") ? asset.path : join(root, asset.path);
                asset.path = fullPath;
                asset.fileName = path.basename(fullPath);
                asset.dirName = path.dirname(fullPath);
                asset.cleanName = path.parse(fullPath).name;
                asset.id = asset.id ?? pathId(asset.path);
                asset.ext = (asset.type ?? path.parse(fullPath).ext).replace(".", "").trim().toLowerCase();
                asset.groupId = c.groupId;
                asset.nExt = norExt(asset.ext);
                asset.name = cleanFileName(asset.name ?? asset.cleanName);
                if (asset.path.includes(configFileName)) {
                    asset.configFile = true;
                    asset.inbuild = false;
                }
            }
        }
        if (changed)
            cleanConfig(config, root);
        return config;
    } catch (e) {
        console.error(e);
        throw e;
    }
}

async function replaceAsync(str, reg, asyncFn) {

    const matches = [];
    str.replace(reg, (...args) => {
        matches.push(args);
        return args[0];
    });

    const replacements = await Promise.all(
        matches.map(args => asyncFn(...args))
    );

    let i = 0;
    return str.replace(reg, () => replacements[i++]);
}

function append(...args) {
    return args.join("");
}

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function displayName(key) {
    return key[0].toUpperCase() + key.slice(1);
}




let processContent = async (asset, c, root) => {
    const fullPath = join(root, asset.path);
    const cleanRegexp = asset.cleanRegexp ?? c.cleanRegexp;
    let funcs = [];
    const readFile = (fp) => {
        try {
            return fs.readFileSync(fp, 'utf8');
        } catch (e) { console.error("Failed to read:", fullPath, e.message); }
        return "";
    }
    let content = readFile(fullPath);
    console.info("processing", content.length, content.replace)
    const checkLoadFiles = async (fileContent) => {
        console.info("checkLoadFiles", fileContent.length)
        let reg = new RegExp(`${c.globalVar}\\.loadFiles\\((.*?)\\)\\s*\\;?`, "gi");
        fileContent = await replaceAsync(fileContent, reg, async (_, files) => {
            let parsed = JSON.parse(`[${files}]`);
            let fContent = "";
            for (let file of parsed) {
                let _as = c.assets.find(x => x.name == file);
                if (_as) {
                    let jsFile = `\n${(await processContent(_as, c, root)).content}\n`;
                    fContent += jsFile;
                } else {
                    console.warn("Asset not found:", file);
                }
            }

            return `\n${fContent}\n`;
        });

        let reg1 = new RegExp(`\\-\\-${c.globalVar}\\-loadFiles\\((.*?)\\)\\s*\\;?`, "gi");
        fileContent = await replaceAsync(fileContent, reg1, async (_, files) => {
            files = files.split(",").map(x => `"${x.split("-").reverse()[0]}"`).join(",")
            console.log("found Files", files);
            let parsed = JSON.parse(`[${files}]`);
            let fContent = "";

            for (let file of parsed) {
                let _as = c.assets.find(x => x.name == file);
                if (_as) {
                    let jsFile = `\n${(await processContent(_as, c, root)).content}\n`;
                    fContent += jsFile;
                } else {
                    console.warn("Asset not found:", file);
                }
            }

            return `\n${fContent}\n`;
        });

        return fileContent;
    }

    const base64Check = async (fileContent) => {
        console.info("base64Check")
        for (let reg of [
            new RegExp(`\\-\\-${c.globalVar}\\-base64\\((.*?)\\)\\s*\\;?`, "gi"),
            new RegExp(`${c.globalVar}\\.base64\\((.*?)\\)\\s*\\;?`, "gi")
        ]) {
            fileContent = await replaceAsync(fileContent, reg, async (_, files) => {
                try {
                    let parsed = files.replace(/[\"\'\`]/g, "");
                    return await toBase64(parsed, root);
                } catch (e) {
                    console.warn(files, "Could not be parsed to base64", e);
                }
            });
        }

        return fileContent;
    }

    const checkFuncMapping = (fileContent) => {
        console.info("checkFuncMapping")
        let reg = new RegExp(`${c.globalVar}\\.funcMaps\\((.*?)\\)\\s*\\;?`, "gi");
        fileContent = fileContent.replace(reg, (_, files) => {
            let parsed = JSON.parse(`[${files}]`);
            funcs.push(...parsed.filter(x => x != undefined && x.length > 0));
            return "";
        });
        if (funcs.length == 0)
            funcs.push("");
        return fileContent;
    }

    const cleanFile = (fileContent) => {
        console.info("cleanFile")
        if (!cleanRegexp)
            return fileContent;
        try {

            let reg = new Function(`return ${cleanRegexp}`)();
            console.log("found regexp trying to execute it", reg, "for asset", asset.name)
            if (reg != null && reg != undefined) {
                fileContent = fileContent.replace(reg, () => "");
                console.log("regexp executed");
            }
        } catch (e) {
            console.error("cleanRegexp Error");
            throw e;
        }

        return fileContent;
    }

    content = await checkLoadFiles(content);
    content = await base64Check(content);
    content = checkFuncMapping(content);
    content = cleanFile(content);
    return { content, funcs };
}


async function build(root, config, appRoot, assetToPreview) {
    try {

        console.log("building data", root)
        const getJs = await minify("js", (fs.readFileSync(join(appRoot, "builderAssets", "get.js"), "utf8")));
        const csBuilder = await minify("js", (fs.readFileSync(join(appRoot, "builderAssets", "build.js"), "utf8")));
        const compressorJs = fs.readFileSync(join(appRoot, "builderAssets", "compressor.js"), "utf8");
        const clsCompressor = new Function(`${compressorJs}; return Compressor;`)();
        const clsFuncMapper = await minify("js", (fs.readFileSync(join(appRoot, "builderAssets", "FuncMapper.js"), "utf8")));
        const files = {};
        for (let c of config) {
            for (const asset of c.assets || []) {
                if (asset.configFile || (assetToPreview && assetToPreview.id !== asset.id) || (asset.inbuild === false && !assetToPreview))
                    continue;
                console.info("parsing", asset.path);
                const fullPath = join(root, asset.path);
                try {
                    let output = asset.output ?? c.output;
                    const format = (asset.output ? (asset.format ?? c.format ?? "esm") : c.format ?? "esm").toLowerCase();
                    const minifyCode = assetToPreview?.minify ?? (asset.minify != undefined ? asset.minify : c.minify ?? true);
                    const compress = assetToPreview?.compress ?? (asset.compress != undefined ? asset.compress : c.compress ?? false);
                    const beautifyCode = assetToPreview?.beautify;
                    const cleanRegexp = asset.cleanRegexp ?? c.cleanRegexp;

                    let type = asset.type ?? path.parse(fullPath).ext.slice(1);
                    let name = asset.name ?? path.parse(fullPath).name.replace(/[^a-zA-Z0-9]/g, "");
                    const res = {
                        contentLength: 0,
                        compressResult: true,
                        compressedLength: 0,
                        resLength: 0,
                        minifiedLength: 0
                    }
                    let { content, funcs } = await processContent(asset, c, root);
                    res.contentLength = content.length;
                    content = minifyCode ? await minify(type, content) : content;
                    res.minifiedLength = Math.abs(res.contentLength - content.length);
                    res.minifiedLength = (res.contentLength > content.length ? ("-") : res.minifiedLength > 0 ? "+" : "") + res.minifiedLength
                    res.compressResult = true;
                    if (compress) {
                        let cText = new clsCompressor(content).compress();
                        compressResult = new clsCompressor(cText).deCompress() == content;
                        content = cText;
                    }
                    res.compressedLength = content.length;

                    if (assetToPreview && !compress && beautifyCode)
                        content = beautify(asset.ext, content);
                    if (assetToPreview) {
                        res.resLength = Math.abs(res.contentLength - res.compressedLength);
                        res.resLength = (res.contentLength > res.compressedLength ? ("-") : res.resLength > 0 ? "+" : "") + res.resLength
                        return {
                            content,
                            ...res
                        };
                    }
                    if (!files[output])
                        files[output] = {
                            ___indent: c.indent,
                            ___keys: c.keys,
                            ___globalVar: c.globalVar,
                            ___format: format,
                        }
                    files[output][name] = {
                        content: content,
                        ___funcs: funcs,
                    }
                } catch (e) {
                    throw `Error on asset:${e.toString()} for file:${fullPath}`;
                }
            }

            let findKeys = (content, globalVar, keys) => {
                console.info("processingKeys")
                let sortedKeys = keys.sort((a, b) => b.length - a.length).map(x => escapeRegex(x));
                let reg = new RegExp(`${globalVar}[.-]keys[.-](${sortedKeys.join("|")})`, "gi");
                let m = undefined;
                let keysFound = [];
                while ((m = reg.exec(content)) !== null) {
                    keysFound.push(m[1])
                }
                if (keysFound.length <= 0)
                    keysFound.push("");
                return keysFound.reduce((a, v) => {
                    if (!a.includes(v))
                        a.push(v);
                    return a;
                }, []);
            }

            for (let p in files) {
                let item = files[p];

                let format = item.___format;
                let minifyCode = item.___minifyCode;
                let indent = item.___indent;
                let ___keysUsed = item.___keys;
                let globalVar = item.___globalVar;
                let compress = item.___compress;
                let filesSettings = {};
                delete item.___format;
                delete item.___indent;
                delete item.___keys;
                delete item.___globalVar;
                for (let key in item) {
                    if (typeof item[key] == "object" && "___funcs" in item[key]) {
                        filesSettings[key] = {
                            funcs: item[key]["___funcs"]
                        }
                        delete item[key]["___funcs"];
                    }
                }



                const externalData = { ___keysUsed }
                const outputPath = join(root, p);
                const isTs = format != "commonjs" && outputPath.endsWith("ts");


                let data = `
                ${isTs ? "// @ts-nocheck\n" : ""}
                /** 
                ** File created by files-assets-linker-editor 
                ** config: ${join(root, configFileName)}
                ** lib: https://github.com/1-AlenToma/files-assets-linker-editor
                */`.replace(/^\s+/gm, '') + "\n";

                let jsGetter = "";
                let _any = format != "commonjs" ? "as any" : "";
                data += `${csBuilder}
                /**
                ** Enable the file compressor by setting 'compress = true' in 'file-assets-linker.json'.
                ** 
                ** This avoids the need for 'JSON.stringify' when handling JS, CSS, and HTML files.
                **
                ** Compressed files are encrypted and not human-readable. Their contents can only
                ** be accessed through the 'keyBuilder' or 'get' methods described below.
                */`.replace(/^\s+/gm, '') + "\n";

                data += `${await minify("js", compressorJs)}\n`;
                data += `${clsFuncMapper}\n`;
                if (isTs) {
                    let systemKeys = "type FileKeyMap = {"
                    for (let key in item) {
                        let funcs = filesSettings[key].funcs;
                        let value = item[key];
                        let typeName = `I${displayName(key)}`;
                        let fileKeys = findKeys(value.content, globalVar, ___keysUsed);
                        data += append(`\ntype ${typeName} = {keys: ${fileKeys.map(x => `"${x}"`).join("|")};`);
                        data += append(`mappedMethods:${funcs?.map(x => `"${x}"`).join("|") ?? ""};`, "}");
                        systemKeys += `${key}:${typeName};`;
                    }
                    systemKeys += "}";
                    data += append("\n", systemKeys += "\n");

                    data += append(
                        `const ___keysUsed = `,
                        JSON.stringify(___keysUsed, undefined, indent),
                        " as const;",
                        `\ntype IFileNames = ${Object.keys(item).map(x => `"${x}"`).join("|")};`,
                        `\ntype IGetter = <T extends IFileNames>(fileKey:T,`,
                        `...keyValues:[key: FileKeyMap[T]["keys"], value: any][]) => string;`
                    )
                    data += append(`\ntype IBuilder<T extends IFileNames> = {`,
                        `key:(key:FileKeyMap[T]["keys"], value: any) => IBuilder<T>;`,
                        `get:()=> string;`,
                        "}"
                    );
                    data += append(`\ntype IServiceView = {injectJavaScript:(js:string) => void; }`)
                    data += append("\ntype BuilderFn = <T extends IFileNames>(fileKey: T) => IBuilder<T>;");
                    data += append(`\ntype IFuncMapper<T extends IFileNames> = { exec:(method:FileKeyMap[T]["mappedMethods"]  | string & {}, ...args:any[]) => IFuncMapper<T>; execWithTimer:(method:FileKeyMap[T]["mappedMethods"]  | string & {}, ...args:any[]) => IFuncMapper<T>; clearTimer:() => IFuncMapper<T>; script:(js:string) => IFuncMapper<T>; postMessage:(msg:string) => IFuncMapper<T>; webView:<W>()=> W; }`)
                    data += append(`\ntype IFuncMapperFn = <T extends IFileNames>(service: IServiceView)=> IFuncMapper<T>;`)

                } else {
                    data += append(
                        `const ___keysUsed = `,
                        JSON.stringify(___keysUsed, undefined, indent),
                        ";"
                    )
                }
                data += `\nconst globalVar = "${globalVar}";`;
                jsGetter += getJs;
                item.get = "##JSGetterFunction";
                item.keyBuilder = "##JSGetterBuilder";
                item.funcMapper = "##JSfuncMapper";
                let builderFn = append(
                    isTs ? "<T extends IFileNames>" : ""
                    , `(file`,
                    isTs ? ":T)" : ")",
                    " => new Builder(file)",
                    isTs ? " as IBuilder<T>" : ""
                )

                let funcMapperFn = append(
                    isTs ? "<T extends IFileNames>" : ""
                    , `(service`,
                    isTs ? ":IServiceView)" : ")",
                    " => new FuncMapper(service)",
                    isTs ? " as IFuncMapper<T>" : ""
                );
                data += `\nconst data = ${JSON.stringify(item, undefined, indent)};`;
                data = data.replace(/"##JSGetterFunction"/g, () => jsGetter);
                data = data.replace(/"##JSGetterBuilder"/g, () => builderFn);
                data = data.replace(/"##JSfuncMapper"/g, () => funcMapperFn);
                if (format != "commonjs")
                    data += "\nexport default data;";
                else data += "\nmodule.exports = data;";

                for (let k in item) {
                    let subKey = typeof item[k] == "object" && item[k]?.content ? ".content" : "";
                    let v = `data.${k}${subKey};`;
                    if (k === "get") {
                        v = `(fileKey, ...keyValues)=> data.${k}${subKey}(fileKey, ...keyValues);`;
                        data += `\nconst ${k}${(isTs) ? ": IGetter" : ""} = ${v}`;
                    } else
                        if (k == "keyBuilder") {
                            v = `(file)=> data.${k}${subKey}(file);`;
                            data += `\nconst ${k}${(isTs) ? ": BuilderFn" : ""} = ${v}`;
                        } else if (k == "funcMapper") {
                            v = `(service)=> data.${k}${subKey}(service);`;
                            data += `\nconst ${k}${(isTs) ? ": IFuncMapperFn" : ""} = ${v}`;
                        } else
                            data += `\nconst ${k} = ${v}`;
                    externalData[k] = true;
                }

                data += append(format != "commonjs" ? "\nexport {\n" : "\n",
                    Object.keys(externalData).map(k => format != "commonjs" ? `${k}` : `module.exports.${k} = ${k};`).join(format != "commonjs" ? ",\n" : "\n"),
                    format != "commonjs" ? "\n}" : ""
                )

                if (isTs) {
                    data += append(`\n\nexport type \n{\nIFileNames,\nIServiceView,\nFileKeyMap,\nIGetter,\nIBuilder,\nBuilderFn,\nIFuncMapper,\nIFuncMapperFn\n}\n`);
                }
                console.log("writing to", outputPath);
                ensureDir(outputPath);
                fs.writeFileSync(outputPath, data, 'utf8');
            }
        }
    } catch (e) {
        console.error("build Error", e);
        const msg = e.toString();

        vscode.window.showInformationMessage((!msg.startsWith("Error") ? 'Error on Build:' : "") + e.toString());
        throw e;
    }
}



module.exports = {
    minify,
    getAssets,
    beautify,
    pathId,
    build,
    cleanConfig,
    configFileName
};

const vscode = acquireVsCodeApi();
let config = [{ assets: [] }];
let currentPath = null;
let editors = {};
let resizeTimer = undefined;
let tabs = {};
let activeTab = null;
let pastActiveTabs = [];
let externalKLib = [];
let previewTextAreaId = "filePreview";
let previewDialog;

let getKey = (key) => {
    if (/[^A-Za-z0-9]/g.test(key))
        return `"${key}"`;
    return key;
}



function buildTree(props, root) {
    const tree = {};

    for (const p of props) {
        const path = p.jsKey.split(".");

        // remove root prefix
        if (path[0] === root) path.shift();

        let current = tree;

        path.forEach((key, i) => {
            if (i === path.length - 1) {
                current[key] = "string"; // or infer type later
            } else {
                current[key] = current[key] || {};
                current = current[key];
            }
        });
    }

    return tree;
}

function treeToTs(obj, indent = 2, hasKey = true, isFirst = true) {
    const pad = " ".repeat(indent);
    return `${hasKey && isFirst != true ? "{\n" : ""}${Object.entries(obj)
        .map(([key, value]) => {
            if (typeof value === "object") {
                if (key.toString().trim().length <= 0)
                    return `${treeToTs(value, indent, false, false)}`;
                let d = `${pad}${getKey(key)}: ${treeToTs(value, indent + 2, true, false)};`;
                return d;
            }

            return `${pad}${getKey(key)}:${value};`;
        })
        .join("\n")}\n${" ".repeat(indent - 2)}${hasKey && isFirst != true ? "}" : ""}`;
}

function fileLoader(asset, globalVar) {
    let g = config.find(x => x.groupId == asset.groupId);
    let loader = {
        js: [
            ["loadFiles(", `${globalVar}.loadFiles:(...files:(${g.assets.filter(x => x.nExt == "js" && x.id !== asset.id).map(x => `'${x.name}'`).join("|")})[]) => void`],
            ["funMaps(", `${globalVar}.funMaps:(...funcNames) => void`]
        ],
        ts: [
            `loadFiles:(...files:(${g.assets.filter(x => x.nExt == "js" && x.id !== asset.id).map(x => `'${x.name}'`).join("|")})[]) => void`,
            `funcMaps:(...funcNames:string[]) => void`
        ],
    };
    return loader;
}

function fileLoaderProps(asset, globalVar, type) {
    let g = config.find(x => x.groupId == asset.groupId);
    let d = [{
        label: `--${globalVar}-loadFiles()`,
        kind: monaco.languages.CompletionItemKind.Variable,
        insertText: `--${globalVar}-loadFiles(`,
        loader: true
    }]
    d.push(...g.assets.filter(x => x.nExt == type && x.id !== asset.id).map(x => {
        return {
            label: `--${globalVar}-${type}File-${x.name}`,
            kind: monaco.languages.CompletionItemKind.Variable,
            insertText: `--${globalVar}-${type}File-${x.name}`
        }
    }));

    return d;

}



function clearLibs() {
    while (externalKLib.length > 0)
        externalKLib.shift().dispose();
}

const assignAssetKeys = (idOrAsset, content) => {
    let asset = typeof idOrAsset != "object" ? assetById(idOrAsset) : idOrAsset;
    clearLibs();

    let globalVar = config.find(x => x.groupId == asset.groupId).globalVar.trim().replace(/ /g, "_");
    function buildCssVars(content) {
        const data = content;
        const props = [{
            label: `--${globalVar}-base64(url|file)`,
            insertText: `--${globalVar}-base64(`, // 👈 better UX
            documentation: `fileAssets: ${globalVar}-base64(url|file)`,
            kind: monaco.languages.CompletionItemKind.Variable,
            jsKey: `${globalVar}.base64(`
        }];

        function walk(obj, prefix, jsPrefix) {
            if (typeof obj !== "object" || obj === null) {
                if (obj != undefined && obj !== null && obj.toString().trim().length > 0)
                    props.push({
                        label: `--${globalVar}-keys-${obj}`,
                        insertText: `--${globalVar}-keys-${obj}`, // 👈 better UX
                        documentation: `fileAssets: ${globalVar}-keys-${obj}`,
                        kind: monaco.languages.CompletionItemKind.Variable,
                        jsKey: `${globalVar}.keys.${obj}`
                    });
                return;
            }

            for (const key of Object.keys(obj)) {
                const value = obj[key];
                const next = prefix ? `${prefix}-${key}` : key;
                const jsNext = jsPrefix ? `${jsPrefix}.${key}` : key;
                if (typeof value === "object" && value !== null) {
                    walk(value, next, jsNext);
                } else {
                    props.push({
                        label: `--${globalVar}-keys-${next}`,
                        insertText: `--${globalVar}-keys-${next}`, // 👈 better UX
                        documentation: `fileAssets: ${globalVar}-keys-${next}`,
                        kind: monaco.languages.CompletionItemKind.Variable,
                        jsKey: `${globalVar}.keys.${jsNext}`
                    });
                }
            }
        }
        data.forEach(x => walk(x))

        return props;
    }
    const _fileLoader = fileLoader(asset, globalVar);
    const _cssLoader = fileLoaderProps(asset, globalVar, "css");
    const _htmlLoader = fileLoaderProps(asset, globalVar, "html");
    const props = buildCssVars(content);
    // log("css Loader", _cssLoader)
    const jsContent = `
    declare const ${globalVar}: {
        ${treeToTs(buildTree(props, globalVar), 4)}
        ${_fileLoader.ts.join(";\n")}
    }`;
    if (asset.nExt == "js") {
        // log(jsContent)
        externalKLib.push(monaco.languages.typescript.javascriptDefaults.addExtraLib(jsContent, `fileKey${asset.id}s.d.ts`))
    }



    const getType = (model, position, type) => {
        try {
            const text = model.getValue();
            const offset = model.getOffsetAt(position);
            const before = text.slice(0, offset);
            const lastOpen = before.lastIndexOf(`<${type}`);
            const lastClose = before.lastIndexOf(`</${type}>`);
            return lastOpen > lastClose;
        } catch (e) {
            error(e)
            return false;
        }
    }


    if (asset.nExt == "css" || asset.nExt == "html" || asset.nExt == "sql") {
        function isInsideCssBlock(model, position, type) {
            try {
                if (!type)
                    type = "{,}";
                else type = "-loadFiles(,)"
                const text = model.getValue();
                const offset = model.getOffsetAt(position);
                const before = text.slice(0, offset);
                const lastOpen = before.lastIndexOf(type.split(",")[0]);
                const lastClose = before.lastIndexOf(type.split(",")[1]);
                return lastOpen > lastClose;
            } catch (e) {
                error("isInsideCssBlock", e)
                return false;
            }
        }
        const provider = {
            triggerCharacters: ["-", '"', "'", "(", ".", "{", "}", globalVar[0] + globalVar[1]],

            provideCompletionItems(model, position) {
                try {
                    const lang = model.getLanguageId();

                    const textUntilPosition = model.getValueInRange({
                        startLineNumber: position.lineNumber,
                        startColumn: 1,
                        endLineNumber: position.lineNumber,
                        endColumn: position.column
                    });

                    const insideScript = lang === "html" && getType(model, position, "script");

                    const insideSql = lang == "sql";

                    const insideStyle =
                        lang === "html" && getType(model, position, "style");

                    let cssFileLoader = insideScript || _cssLoader.find(x => x.loader = true);
                    let htmlFileLoader = insideScript || _htmlLoader.find(x => x.loader = true);
                    let insideCssBlock = insideScript || isInsideCssBlock(model, position);
                    let insideFileLoader = insideScript || isInsideCssBlock(model, position, true);
                    let insideCssBlockLoader = insideScript || (!insideCssBlock && insideFileLoader);

                    if (insideScript || insideSql) {
                        let item = {
                            suggestions: [
                                ...props.map(p => ({
                                    label: p.jsKey,
                                    kind: monaco.languages.CompletionItemKind.Property,
                                    insertText: p.jsKey
                                })), ..._fileLoader.js.map(x => ({
                                    label: x[1],
                                    kind: monaco.languages.CompletionItemKind.Method,
                                    insertText: x[0]
                                }))
                            ]
                        }
                        return item;
                    }

                    // =========================
                    // CSS FILE
                    // =========================
                    if (lang === "css") {
                        return {
                            suggestions: [...(insideCssBlockLoader || !insideCssBlock ? [] : props), ...(!insideCssBlock ? (insideCssBlockLoader ? _cssLoader.filter(x => !x.loader) : [cssFileLoader]) : [])].map(p => ({
                                label: p.label,
                                kind: p.kind ?? monaco.languages.CompletionItemKind.Variable,
                                insertText: p.insertText
                            }))
                        };
                    }

                    // =========================
                    // HTML FILE
                    // =========================
                    if (lang === "html") {

                        const isCssContext =
                            insideStyle || textUntilPosition.includes("var(");

                        const isAttribute = /=\s*["'][^"']*$/.test(textUntilPosition);

                        /*  if (!isCssContext && !isAttribute) {
                              return { suggestions: [] };
                          }*/

                        return {
                            suggestions: [
                                ...(insideCssBlockLoader || (!insideCssBlock && insideStyle) ? [] : props),
                                ...(!insideCssBlock && insideStyle ? (insideCssBlockLoader ? _cssLoader.filter(x => !x.loader) : [cssFileLoader]) : []),
                                ...(!insideStyle ? (insideFileLoader ? _htmlLoader.filter(x => !x.loader) : [htmlFileLoader]) : []),
                            ].map(p => ({
                                label: p.label,
                                kind: p.kind ?? monaco.languages.CompletionItemKind.Variable,
                                insertText: p.insertText,
                                documentation: "asset variable"
                            }))
                        };
                    }

                    return { suggestions: [] };
                } catch (e) {
                    console.error(e);
                    return { suggestions: [] };
                }
            }
        };


        externalKLib.push(monaco.languages.registerCompletionItemProvider("css", { ...provider }));

        externalKLib.push(monaco.languages.registerCompletionItemProvider("html", { ...provider }));

        externalKLib.push(monaco.languages.registerCompletionItemProvider("sql", { ...provider }));
    }

}

const checkKeys = (groupId, keys) => {
    console.log("checkeing Keys", groupId)
    let g = config.find(x => x.groupId == groupId);
    if (!g) {
        console.warn("group not found for id", groupId);
        return;
    }
    g.keys = keys ?? g.keys;
    if (g.keys.length <= 0 || !editors[activeTab]) {
        clearLibs();
        return;
    }
    assignAssetKeys(activeTab, g.keys);
}


const dialog = () => {
    const alertMsg = {
        onHide: undefined,
        pre: () => {
            if (alertMsg.value)
                return alertMsg;
            let zIndex = 100 + $(".blur").length;
            let blur = $("<div />", { "class": "blur" }).css({ zIndex: zIndex });
            let div = $("<div />", { "class": "dialog alert-d" }).css({ zIndex: zIndex + 1 }).html(`<div><p></p><a class="close">x</a></div><div></div>`);
            alertMsg.value = div;
            alertMsg.blur = blur;
            $("body").append(blur, div);
            div.find("div:first-child .close").click(() => {
                alertMsg.hide();
            });
            return alertMsg;
        },
        value: undefined,
        blur: undefined,
        size: ({ w, h }) => {
            if (w != undefined)
                alertMsg.value.css({ width: w });
            if (h != undefined)
                alertMsg.value.css({ height: h });

            return alertMsg;
        },
        set: (title, content) => {
            alertMsg.value.find("div:first-child p").html(title);
            if (typeof content == "string")
                alertMsg.value.find("div:last-child").html(content);
            else alertMsg.value.find("div:last-child").append(content);

            return alertMsg;

        },
        yesNo: (title, content) => {
            return new Promise(r => {
                let html = `
            <div class="btnContainer">
                <button>Yes</button>
                <button>No</button>
            </div>
        `;
                alertMsg.set(title, content + html);
                alertMsg.show();
                alertMsg.value.find("div:last-child > div > button:first-child").click(() => {
                    alertMsg.hide();
                    r(true);
                });

                alertMsg.value.find("div:last-child > div > button:last-child").click(() => {
                    alertMsg.hide();
                    r(false);
                });

            });

        },
        show: (onHide) => {
            alertMsg.value.show("slow");
            alertMsg.blur.show();
            alertMsg.onHide = onHide;
            return alertMsg;
        },
        hide: () => {
            alertMsg.blur.hide();
            alertMsg.value.hide("slow", () => alertMsg.disposed());
            return alertMsg;
        },
        disposed: () => {
            alertMsg.value.remove();
            alertMsg.blur.remove();
            alertMsg.value = alertMsg.blur = undefined;
            alertMsg.onHide?.();
        }
    }

    return alertMsg.pre();
}

const log = (...args) => {
    vscode?.postMessage?.({ type: "log", data: args });
}


const error = (...args) => {
    vscode?.postMessage?.({ type: "error", data: args });
}

const warn = (...args) => {
    vscode?.postMessage?.({ type: "warn", data: args });
}



function assetById(id) {
    let asset = undefined;
    for (let c of config) {
        for (let a of c.assets) {
            if (a.id == id) {
                asset = a;
                break;
            }
        }
    }

    return asset;
}


function closeTab(id) {
    log("closing tab", id)
    const tab = tabs[id];
    editors[id]?.dispose();
    tab.panel.remove();
    tab.btn.remove();
    delete tabs[id];
    delete editors[id];
    let keys = Object.keys(tabs);
    if (activeTab == id || keys.length == 0) {
        activeTab = undefined;
        if (keys.length > 0)
            activateTab(keys[0])
    }
    checkButtons();
}
function createTab(id) {
    if (tabs[id]) return tabs[id].panel;
    let asset = assetById(id) ?? {};
    const tabBar = document.getElementById("tabBar");
    const tabPanels = document.getElementById("tabPanels");

    // button
    const btn = document.createElement("div");
    btn.className = "tab-btn";
    btn.innerHTML = `<span class="${asset.nExt}">${asset.fileName || id}</span><a class="changed"></a><a class="close">x</a>`;
    btn.setAttribute("title", asset.path || "");

    // panel
    const panel = document.createElement("div");
    panel.className = "tab-panel";
    panel.id = id;
    panel.innerHTML = "";

    btn.onclick = async (e) => {
        try {
            let target = e.target;
            if (!target.classList.contains("close"))
                activateTab(id);
            else {
                let yes = !tabs[id].hasChange() || await dialog().size({ h: "110px" }).yesNo("Closing tab", "You will lose all unsaved changes for this file.\nAre you sure")
                if (yes)
                    closeTab(id);

            }
        } catch (e) {
            error("tab error", e.toString())
        }
    }

    tabBar.appendChild(btn);
    tabPanels.appendChild(panel);

    tabs[id] = { btn, panel, hasChange: () => validateTabHasChange(asset.id || id) };

    if (!activeTab) activateTab(id);

    return panel;
}

function scrollToTab() {
    if (activeTab == undefined)
        return;

    let tabBar = document.getElementById("tabBar");
    let tab = tabBar.querySelector(".active");
    tabBar.scrollLeft = tab.offsetLeft - (tabBar.clientWidth / 2) + (tab.clientWidth / 2);

}

function activateTab(id) {
    log("activating tab", id);
    const asset = assetById(id);
    for (let key in tabs) {
        const t = tabs[key];
        t.btn.classList.remove("active");
        t.panel.classList.remove("active");
    }

    const tab = tabs[id];
    if (!tab) {
        warn(`${id} not found, assets`, asset?.path);
        return;
    }

    tab.btn.classList.add("active");
    tab.panel.classList.add("active");

    activeTab = id;
    if (asset)
        selectAsset(asset);
    scrollToTab();
}

function validateTabHasChange(id) {
    try {
        if (id === null || id == undefined)
            return false;
        let tab = tabs[id];
        let asset = assetById(id)
        let editor = editors[id];
        if (!tab || !asset)
            return;


        let value = editor.getValue();
        let hasChange = tab.value !== value;
        if (!hasChange)
            tab.btn.querySelector(".changed").style.display = "none";
        else tab.btn.querySelector(".changed").style.display = "block";
        return hasChange;
    } catch (e) {
        error("validateTabHasChange error", e.toString(), "with id", id);
        throw e;
    }
}

function loadMonaco() {
    return new Promise((resolve) => {

        if (window.monaco || !window.appSettings.db.useOnlineEditor) return resolve();
        try {

            require.config({
                paths: {
                    vs: window.appSettings.monacoPath
                }
            });

        } catch (e) {
            error(e.toString())
        }

        require(["vs/editor/editor.main"], () => resolve());
    });
}


loadMonaco();
async function getEditor(id, lang, sContainer) {
    try {
        if (editors[id]) {
            if (!sContainer)
                activateTab(id);
            return editors[id];
        }

        await loadMonaco();


        const container = sContainer ?? createTab(id); // <-- use id properly
        if (!container) {
            throw new Error(`Container not found: ${id}`);
        }



        const editor = window.monaco.editor.create(container, {
            value: "",
            language: lang || "javascript",
            theme: window.appSettings.themeKind === 1 ? "vs" : "vs-dark",
            automaticLayout: true,
            readOnly: id === previewTextAreaId
        });
        window.monaco.languages.typescript.javascriptDefaults.setEagerModelSync(true);
        window.monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
            noSemanticValidation: false,
            noSyntaxValidation: false
        });
        window.monaco.languages.html.htmlDefaults.setOptions({
            format: true,
            suggest: {
                html5: true
            },
            embeddedLanguages: {
                script: "javascript"
            }
        })


        window.monaco.languages.typescript.javascriptDefaults.setEagerModelSync(true);
        log("added editor, id", id, "lang:", lang)

        let disposables = [];
        const bindCommand = () => {
            // disposables = [];

            disposables.push(
                editor.addAction({
                    id: "my-copy",
                    label: "My Copy",
                    keybindings: [window.monaco.KeyMod.CtrlCmd | window.monaco.KeyCode.KeyC],
                    run: () => {
                        document.execCommand("copy");
                    }
                })
            );
            disposables.push(
                editor.addAction({
                    id: "my-paste",
                    label: "My paste",
                    keybindings: [window.monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyV],
                    run: async () => {
                        const text = await navigator.clipboard.readText();
                        const selection = editors[sContainer ? previewTextAreaId : activeTab].getSelection();
                        if (!selection) {
                            return;
                        }

                        // Replace the current contents with the text from the clipboard.
                        editors[sContainer ? previewTextAreaId : activeTab].executeEdits("clipboard", [{
                            range: selection,
                            text: text,
                            forceMoveMarkers: true,
                        }]);
                    }
                })
            );

            disposables.push(
                editor.addAction({
                    id: "my-cut",
                    label: "My cut",
                    keybindings: [window.monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyX],
                    run: () => {
                        if (editors[sContainer ? previewTextAreaId : activeTab].hasTextFocus())
                            editors[sContainer ? previewTextAreaId : activeTab].trigger('keyboard', 'editor.action.clipboardCutAction', null);
                    }
                })
            );


        }

        editor.onDidBlurEditorText(() => {
            disposables.forEach(d => d.dispose());
        })

        editor.onDidFocusEditorText(() => {
            bindCommand();
        });

        if (!sContainer)
            editor.onDidChangeModelContent((event) => {
                log("data changes", id)
                tabs[id]?.hasChange();
            });

        editors[id] = editor;
        if (!sContainer)
            activateTab(id);
        setTimeout(() => {
            editor.focus();
        }, 200);
        return editor;

    } catch (e) {
        error(e.toString())
        throw e;
    }
}


async function setEditorValue(id, path, content, ext) {
    try {
        log?.(`setting editor value. id:${id} path:${path} contentSize:${content.length}`);
        const lang = getLang(id, ext);
        let editor = ext ? editors[id] : await getEditor(id, lang);
        let model = editor.getModel();

        if (tabs[id] && !tabs[id].value)
            tabs[id].value = content;

        if (!model) {
            model = monaco.editor.createModel(content, lang);
            editor.setModel(model);
        } else {
            monaco.editor.setModelLanguage(model, lang);
            editor.setValue(content || '');
        }
    } catch (e) {
        error(e.toString())
        throw e;
    }
}


window.addEventListener('message', async event => {
    const msg = event.data;
    if (msg.error)
        return;
    //vscode.postMessage({ type: 'log', data: "jsGot message [" + msg.type + "]", contnet: msg });
    if (msg.type === 'init') {
        config = msg.config;
        renderList();
    }

    if (msg.type == "filePreviewBuild") {
        await setEditorValue(previewTextAreaId, msg.path, msg.data.content, msg.nExt);
        editors[previewTextAreaId]?.updateOptions({
            wordWrap: msg.wordWrap ? "on" : "off"
        });
        for (let key in msg.data) {
            if ($('.btnSelectorContainer.var').has(`.${key}`))
                $('.btnSelectorContainer.var').find(`.${key} span`).html(msg.data[key]);
        }
        //editors[previewTextAreaId].setValue(msg.content);
    }

    if (msg.type == "configChanged") {
        if (await dialog().size({ h: "150px" }).yesNo("Config Changed", "file-assets-linker.json has been changed, do you want to reload"))
            reload();
    }

    if (msg.type == "checkKeys") {
        checkKeys(msg.groupId, msg.content.keys);
    }

    if (msg.type === "reload") {
        console.log("Reloading due to:", msg.file);
        // simplest approach:
        // location.reload();
    }

    if (msg.type === 'fileContent') {
        currentPath = { id: msg.id, path: msg.path }
        await setEditorValue(msg.id, msg.path, msg.content.text)
        checkKeys(msg.groupId, msg.content.keys);
    }

    if (msg.type === 'format') {
        setEditorValue(msg.id, msg.path, msg.content)
    }
});

function selectAsset(asset) {
    try {
        let id = asset.id || asset.asset.id;
        currentPath = { id: id, path: asset.path || asset.asset.path };
        log("selecting assets", id)
        let li = document.querySelector(`li[id="${id}"]`);
        for (let item of [...document.querySelectorAll("li.selected")])
            item.classList.remove("selected")
        if (li)
            li.classList.add("selected");

        checkKeys(asset.groupId);
    } catch (e) {
        error(e.toString())
    } finally {
        checkButtons();
    }
}

function renderList() {
    log("render config");
    const el = document.getElementById('list');
    el.innerHTML = '';
    const root = { name: "root", children: {} };
    for (let c of config) {
        for (const a of c.assets) {

            const outputDir = a.output ? a.dirName : c.dirName ?? c.output;
            const outPutName = a.output ? a.output : c.output ?? c.outputDir;
            const fileTitle = `${a.path} => ${a.output || c.output}$${a.name || a.cleanName}`;

            let current = root;

            if (!current.children[outputDir]) {
                current.children[outputDir] = {
                    type: "folder",
                    name: outPutName,
                    children: {},
                    id: a.id,
                    title: outputDir
                };
            }
            current = current.children[outputDir];
            // add file at final folder
            current.children[a.fileName || a.path.split('/').pop()] = {
                type: "file",
                name: a.fileName || a.path.split('/').pop(),
                asset: a,
                id: a.id,
                title: fileTitle
            };
        }
    }

    // ---------------------------
    // 2. Render recursive tree
    // ---------------------------
    function renderNode(node) {
        const ul = document.createElement('ul');
        Object.values(node.children).forEach(child => {
            const li = document.createElement('li');
            li.textContent = child.name;
            li.setAttribute("title", child.title);



            if (child.type === "file") {
                li.id = child.id;
                li.classList.add("file")
                li.classList.add(child.asset.nExt);
                li.onclick = (e) => {
                    e.stopPropagation();
                    if (!tabs[child.asset.id]) {
                        selectAsset(child.asset);
                        openFile(child.asset);
                    } else activateTab(child.asset.id);
                };
            }

            if (child.type === "folder") {
                li.classList.add("folder");
                li.textContent = child.name.split("\\").reverse()[0]
                const childUl = renderNode(child);
                li.appendChild(childUl);

                li.onclick = (e) => {
                    e.stopPropagation();
                    li.classList.toggle("collapsed");
                };
            }

            ul.appendChild(li);
        });

        return ul;
    }

    el.appendChild(renderNode(root));
    let selectedAsset = undefined;
    config.forEach(x => {
        x.assets.forEach(a => {
            let p = pastActiveTabs.find(p => p.id == a.id);
            if (p) {
                if (p.selected)
                    selectedAsset = a;
                selectAsset(a);
                openFile(a);
            }
        });
    })
    if (selectedAsset)
        setTimeout(() => {
            activateTab(selectedAsset.id);
        }, 500);


    pastActiveTabs = [];
}

function openFile(asset) {
    vscode.postMessage({ type: 'loadFile', ...asset });
}

async function saveFile(asset) {
    asset = asset || assetById(currentPath.id);
    if (!asset || !asset.id) return;
    let editor = editors[asset.id];
    if (!editor) {
        warn("editor could not be found", asset.id)
        return;
    }
    tabs[asset.id].value = editor.getValue();
    tabs[asset.id].hasChange();
    vscode.postMessage({
        type: 'saveFile',
        ...asset,
        content: editor.getValue()
    });
}

function saveAllFiles() {
    for (let id in tabs) {
        let asset = assetById(id);
        let tab = tabs[id];
        if (asset && tab.hasChange())
            saveFile(asset);
    }
}

async function reload() {
    let hasChange = false;
    for (let k in tabs) {
        let tab = tabs[k];
        if (tab.hasChange()) {
            hasChange = true;
            break;
        }
    }
    if (!hasChange || await dialog().size({ h: "90px" }).yesNo("Reload", "You will lose all unsaved changes.\nAre you sure")) {
        for (let id in tabs) {
            pastActiveTabs.push({ id, selected: id == activeTab })
            closeTab(id);
        }
        currentPath = null;
        activeTab = undefined;
        tabs = {};
        editors = {};
        vscode.postMessage({ type: 'config' });
    }
}

const checkChange = (alrt) => {
    for (let k in tabs) {
        let tab = tabs[k];
        if (tab.hasChange()) {
            if (alrt != false)
                dialog().size({ h: "70px" }).set("Attention", "Please save all your work before continue").show();
            return true;
        }
    }
    return false
}

function build() {
    try {
        if (!checkChange())
            vscode.postMessage({ type: 'build', config });
    } catch (e) {
        console.error("build.error:", e);
    }
}


function getLang(id, ext) {
    ext = ext ?? assetById(id).nExt;
    if (ext.endsWith('js')) return 'javascript';
    if (ext.endsWith('css')) return 'css';
    if (ext.endsWith('html')) return 'html';
    if (ext.endsWith('json')) return 'json';
    if (["sql", "mysql", "postgresql", "sqlite", "tsql", "plsql"].includes(ext.toLowerCase())) return "sql";
    return 'plaintext';
}

function formatCode() {
    log("formating")
    if (currentPath) {
        vscode.postMessage({
            type: "format",
            ...assetById(currentPath.id),
            content: editors[currentPath.id].getValue()
        });
        editors[currentPath.id].getAction("editor.action.formatDocument").run();
    }
}

// Ctrl+S save file
window.addEventListener('keydown', (e) => {
    const key = [e.code, e.key.toLowerCase()];
    const isCmd = e.ctrlKey || e.metaKey || e.altKey;



    if (isCmd && e.shiftKey && ["p", "KeyP"].some(x => key.includes(x))) {
        if (!previewDialog)
            filePreview();
        else previewDialog.hide();
    }

    if (editors[previewTextAreaId])
        return;

    if (isCmd && ["s", "KeyS"].some(x => key.includes(x))) {
        e.preventDefault();
        saveFile();
    }

    if (isCmd && e.shiftKey && ["b", "KeyB"].some(x => key.includes(x))) {
        e.preventDefault();
        log("build")
        build();
    }


    if (isCmd && e.shiftKey && ["r", "KeyR"].some(x => key.includes(x))) {
        e.preventDefault();
        reload();
    }

    if (isCmd && ["f", "KeyF"].some(x => key.includes(x))) {
        e.preventDefault();
        formatCode();
    }
});


const checkButtons = () => {
    console.log("checkButtons", activeTab)
    document.querySelectorAll("#btnSave, #btnSaveAll, #btnFormat").forEach(x => {
        if (activeTab != undefined)
            x.classList.remove("disabled");
        else
            x.classList.add("disabled");
    })
}

function filePreview() {

    let select = $("<select />");
    select.append($("<option value='-1' selected='true'>Choose File</option>"))
    for (let c of config) {
        let optgroup = $("<optgroup />", { label: c.dirName ?? c.output });
        select.append(optgroup);
        for (let asset of c.assets) {
            if (asset.assetKey)
                continue;
            let option = $("<option />", { value: asset.id, html: `${asset.fileName}=> ${asset.name}` });
            optgroup.append(option);
        }
    }

    let label = $(`<label>Choose File to Preview</label>`);
    let div = $("<div />", { "class": "filePreview" }).append(label, select);
    div.append(`<div class='btnSelectorContainer btnContainer'>
        <a class='minify'>MiniFy</a>
        <a class='compress'>Compress</a>
        <a class='beautify'>Beautify for editor only</a>
        <a class='wordWrap'>WordWrap</a></div>`);
    div.append(`
        <div class='btnSelectorContainer var'>
            <a class='compressResult'>Compress Success(original code == descopressed code):<span></span></a>
             <a class='minifiedLength'>Minified:<span></span></a>
            <a class='resLength'>Compressed:<span></span></a>
        </div>
        `)

    div.append("<div class='editor'></div>");
    const send = () => {
        let selected = select.val();
        if (selected == "-1")
            return;

        const asset = assetById(parseInt(selected));
        getEditor(previewTextAreaId, getLang(previewTextAreaId, asset.nExt), div.find(".editor")[0]);
        vscode.postMessage({
            type: 'filePreview', ...asset,
            minify: div.find(".minify").hasClass("selected"),
            compress: div.find(".compress").hasClass("selected"),
            wordWrap: div.find(".wordWrap").hasClass("selected"),
            beautify: div.find(".beautify").hasClass("selected")
        });
    }

    div.find(".btnContainer > a").on("click", function () {
        $(this).toggleClass("selected");
        send();
    })
    div.find("input, select").on("change", function () {
        send();
    });
    previewDialog = dialog().size({ w: "90%", h: "90%" }).set("File Build Preview", div).show(() => {
        editors[previewTextAreaId]?.dispose();
        delete editors[previewTextAreaId];
        previewDialog = undefined;
    });

}

function saveDbCahnges() {
    vscode.postMessage({ type: 'dbSettings', data: { ...window.appSettings.db } });
}

window.addEventListener("load", () => {
    vscode.postMessage({ type: 'config' });
    window.__initialized = true;
    document.getElementById("btnSave").addEventListener("click", () => activeTab != undefined && saveFile());
    document.getElementById("btnSaveAll").addEventListener("click", () => activeTab != undefined && saveAllFiles());
    document.getElementById("btnBuild").addEventListener("click", () => build());
    document.getElementById("btnReload").addEventListener("click", () => reload());
    document.getElementById("btnFormat").addEventListener("click", () => activeTab != undefined && formatCode());
    document.getElementById("btnPreview").addEventListener("click", () => filePreview());
    let chkuseOnlineEditor = document.getElementById("chkUseOnlineEditor");
    if (window.appSettings.db.useOnlineEditor)
        chkuseOnlineEditor.classList.add("active");
    chkuseOnlineEditor.addEventListener("click", (e) => {
        if (!checkChange()) {
            window.appSettings.db.useOnlineEditor = !window.appSettings.db.useOnlineEditor;
            if (window.appSettings.db.useOnlineEditor)
                chkuseOnlineEditor.classList.add("active");
            else chkuseOnlineEditor.classList.remove("active");
            saveDbCahnges();
        }
        //else if (window.appSettings.db.useOnlineEditor !== e.target.checked)
        // e.target.checked = window.appSettings.db.useOnlineEditor;

    });
    let resizing = false;
    let sidebar = document.getElementById("sidebar");
    let _tabs = document.getElementById("tabs");
    let mainItem = document.querySelector(".mainItem");
    let startX, startWidth = 0;
    const padding = 10;

    const pageCalc = () => {
        _tabs.style.width = (mainItem.clientWidth - sidebar.clientWidth) + "px";
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            window.appSettings.db.rightPanelWidth = sidebar.clientWidth - padding
            saveDbCahnges();
        }, 100);
    }
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            pageCalc();
        }, 100);
    })
    document.querySelector(".panel").addEventListener("mousedown", function (e) {
        startX = e.clientX;
        startWidth = sidebar.offsetWidth - padding;
        resizing = true;
    });

    window.addEventListener("mouseup", function (e) {
        resizing = false;
    });


    window.addEventListener("mousemove", (e) => {
        if (!resizing) return;

        const delta = e.clientX - startX;
        let newWidth = startWidth + delta;

        // Optional limits
        newWidth = Math.max(150, Math.min(newWidth, 600));

        sidebar.style.width = newWidth + "px";
        pageCalc();
    });
    if (window.appSettings.db.rightPanelWidth != undefined)
        sidebar.style.width = window.appSettings.db.rightPanelWidth + "px";
    pageCalc();
});

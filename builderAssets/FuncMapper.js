class FuncMapper {
    #service = undefined;
    #timer = undefined;
    constructor(service) {
        this.#service = service;
    }

    execWithTimer(method, ms, ...args) {
        this.clearTimer();
        this.#timer = setTimeout(() => {
            this.exec(method, ...args);
        }, ms);

        return this;
    }

    exec(method, ...args) {
        try {
            if (!method.includes("(")) {
                const serializedArgs = args.map(a => JSON.stringify(a)).join(",");
                method = `${method}(${serializedArgs});`;
            }
            else if (args.length > 0)
                throw "self Callable function cant have args, try using script instead";
            let func = `try{${method}}catch(e){console.warn("exec could not be executed",e);}\ntrue;`;
            this.#service.injectJavaScript?.(func);
        } catch (e) {
            console.error("exec could not execute method", method, e);
        }

        return this;
    }

    script(js) {
        try {
            let func = `try{${js}}catch(e){console.warn("script could not be executed",e);}\ntrue;`;
            this.#service.injectJavaScript?.(func);
        } catch (e) {
            console.error("script could not be executed", js, e);
        }
        return this;
    }

    postMessage(msg) {
        try {
            this.#service.postMessage?.(msg);
        } catch (e) {
            console.error(e);
        }
        return this;
    }

    webView(){
        return this.#service;
    }

    clearTimer() {
        clearTimeout(this.#timer);
        return this;
    }


}
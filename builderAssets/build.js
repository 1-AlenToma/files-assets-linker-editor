class Builder {
    #keyValues = [];
    #file = "";
    constructor(file) {
        this.#file = file;
    }

    key(key, value) {
        if (key == undefined
            || key == null
            || key.trim().length == 0
            || value == undefined || value == null)
            throw "key or value cannot be null";
        this.#keyValues.push([key, value]);
        return this;
    }

    get() {
        return data.get(this.#file, ...this.#keyValues);
    }
}
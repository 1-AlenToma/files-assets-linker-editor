function get(fileKey, ...keyValues) {
    try {
        function escapeRegex(str) {
            return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        }

        function isJson(value) {
            try {
                if (!value) return false;
                const trimmed = value.trim();
                if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
                JSON.parse(trimmed);
                return true;
            } catch {
                return false;
            }
        }

        function normalizeValue(value) {
            if (isJson(value)) return value;

            const lower = value.toLowerCase();

            if (["true", "false", "null"].includes(lower)) return lower;

            if (!isNaN(value) && value.trim() !== "") return value;

            return JSON.stringify(value);
        }

        let item = data[fileKey];
        if (item && typeof item == "object") {
            item = item.content;
            if (!item)
                return item;
            if (new Compressor(item).isCompressed(item))
                data[fileKey].content = item = new Compressor(item).deCompress();
        } else {
            if (!item)
                return item;
            if (new Compressor(item).isCompressed(item))
                data[fileKey] = item = new Compressor(item).deCompress();
        }

        if (keyValues.length <= 0)
            return item;
        const es = "(\\\\)?"
        let items = [];
        for (let keyValue of keyValues) {
            const key = keyValue[0];
            const value = keyValue[1];
            const safeKey = escapeRegex(key);
            const cssSafeKey = escapeRegex(key.replace(/\./g, "-"));
            items.push({ key, safeKey, cssSafeKey, value, verValue: normalizeValue(value) });
        }

        for (let keyValue of items.sort((a, b) => b.key.length - a.key.length)) {
            const { key, safeKey, cssSafeKey, value, verValue } = keyValue;
            // for css and html style
            let reg0 = new RegExp(
                `var${es}\\(\\s*--${globalVar}-keys-(${cssSafeKey})\\s*${es}\\)`,
                "gi"
            );

            let reg1 = new RegExp(
                `var${es}\\(\\s*${globalVar}-keys-(${cssSafeKey})\\s*${es}\\)`,
                "gi"
            );

            // for css and html style, make sure we did not miss any, thar are not inside var
            let reg2 = new RegExp(
                `--${globalVar}-keys-(${cssSafeKey})`,
                "gi"
            );

            // for html script and js
            let reg3 = new RegExp(
                `${globalVar}\\.keys\\.(${safeKey})`,
                "gi"
            );

            item = item
                .replace(reg0, value)
                .replace(reg1, value)
                .replace(reg2, value)
                .replace(reg3, verValue);

        }
        return item;
    } catch (e) {
        console.error("files-assets-linker-editor.get.Error:", e);
        throw e;
    }
}
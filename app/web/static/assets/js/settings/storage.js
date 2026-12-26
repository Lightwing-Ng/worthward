/* Code version: v1.1.1 */

export function attachStorageSettings(translateUi) {
    const form = document.querySelector("[data-project-storage]");
    if (!form || form.dataset.storageBound) return;
    form.dataset.storageBound = "1";
    const local = form.elements.local_root;
    const backup = form.elements.backup_root;
    const save = form.querySelector('button[type="submit"]');
    const refresh = form.querySelector("[data-storage-refresh]");
    const feedback = form.querySelector("[data-storage-feedback]");
    const localState = form.querySelector("[data-storage-local-state]");
    const inventory = form.querySelector("[data-storage-inventory]");
    const summary = form.querySelector("[data-storage-summary]");
    const choices = form.querySelectorAll("[data-storage-choose]");
    const dialog = form.querySelector("#storage_picker");
    const up = dialog.querySelector("[data-storage-up]");
    const home = dialog.querySelector("[data-storage-home]");
    const path = dialog.querySelector("[data-storage-path]");
    const folders = dialog.querySelector("[data-storage-folders]");
    const select = dialog.querySelector("[data-storage-select]");
    let target = null;
    let listing = null;
    let pending = null;
    let savedPaths = null;
    let busy = false;

    function render(data) {
        local.value = data.local_root;
        backup.value = data.backup_root;
        local.readOnly = !data.local_editable;
        localState.hidden = data.local_editable && !data.restart_required;
        localState.textContent = data.restart_required
            ? [translateUi("Restart required. Current folder"), data.active_root].join(" · ")
            : translateUi("The launch environment controls the local folder.");
        form.querySelector("[data-storage-count]").textContent = data.backup_available
            ? data.snapshot_count.toLocaleString("en-US") : "—";
        const latest = data.latest_snapshot || "";
        const match = latest.match(/^(\d{4})-(\d{2})-(\d{2})\//);
        const date = form.querySelector("[data-storage-date]");
        date.textContent = match ? window.WORTHWARD_BOOTSTRAP.dateDisplay.formatFullDateParts({
            year: Number(match[1]), monthIndex: Number(match[2]) - 1, day: Number(match[3]),
        }) : "";
        date.hidden = !match;
        form.querySelector("[data-storage-latest]").textContent = latest.split("/").pop();
        summary.hidden = !latest || !data.backup_available;
        form.querySelector("[data-storage-empty]").textContent = !data.backup_available
            ? translateUi("Backup folder unavailable.")
            : latest ? "" : translateUi("No encrypted snapshots found.");
        savedPaths = {local: local.value, backup: backup.value};
        inventory.hidden = false;
    }

    function fetchStorage(body, signal) {
        return fetch(form.action, {
            method: body ? "POST" : "GET",
            mode: "same-origin",
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            headers: {
                "X-CSRF-Token": window.WORTHWARD_APP.security.investmentCsrfToken,
                ...(body ? {"Content-Type": "application/json"} : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal,
        });
    }

    async function browse(folder) {
        pending?.abort();
        const controller = new AbortController();
        pending = controller;
        listing = null;
        up.disabled = home.disabled = select.disabled = true;
        path.textContent = translateUi("Loading");
        folders.replaceChildren();
        try {
            const response = await fetchStorage({browse: folder}, controller.signal);
            const data = await response.json();
            if (controller.signal.aborted || !dialog.open) return;
            if (!response.ok) {
                path.textContent = translateUi(data.error || "Cannot browse this folder.");
                return;
            }
            const buttons = document.createDocumentFragment();
            const icon = form.querySelector(".icon-settings-storage");
            for (const entry of data.directories) {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = entry.name;
                button.prepend(icon.cloneNode());
                button.addEventListener("click", () => void browse(entry.path));
                buttons.append(button);
            }
            if (buttons.childElementCount) folders.replaceChildren(buttons);
            else folders.textContent = translateUi("No subfolders.");
            folders.scrollTop = 0;
            listing = data;
            path.textContent = data.path;
            up.disabled = !data.parent;
            select.disabled = false;
        } catch {
            if (!controller.signal.aborted) path.textContent = translateUi("Cannot browse this folder.");
        } finally {
            if (pending === controller) {
                pending = null;
                home.disabled = false;
            }
        }
    }

    for (const button of choices) {
        button.addEventListener("click", () => {
            target = form.elements.namedItem(button.dataset.storageChoose);
            dialog.querySelector("#storage_picker_title").textContent = button.getAttribute("aria-label");
            void browse(target.value);
            dialog.showModal();
        });
    }
    home.addEventListener("click", () => void browse(""));
    up.addEventListener("click", () => void browse(listing.parent));
    select.addEventListener("click", () => {
        target.value = listing.path;
        target.dispatchEvent(new Event("input", {bubbles: true}));
        dialog.close();
    });
    dialog.querySelector("[data-storage-cancel]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
        if (dialog.open) return;
        pending?.abort();
        folders.replaceChildren();
        path.textContent = "";
        target = listing = null;
    });
    form.addEventListener("input", () => {
        if (!savedPaths) return;
        const backupChanged = backup.value !== savedPaths.backup;
        const dirty = backupChanged || local.value !== savedPaths.local;
        inventory.hidden = backupChanged;
        feedback.hidden = !dirty;
        feedback.classList.remove("is-error", "is-success");
        feedback.textContent = dirty ? translateUi("Unsaved changes.") : "";
    });

    async function request(saving) {
        if (busy || (saving && !savedPaths)) return;
        busy = true;
        form.setAttribute("aria-busy", "true");
        save.disabled = refresh.disabled = local.disabled = backup.disabled = true;
        for (const button of choices) button.disabled = true;
        feedback.classList.remove("is-error", "is-success");
        feedback.hidden = false;
        feedback.textContent = translateUi(saving ? "Saving..." : "Loading");
        try {
            const response = await fetchStorage(saving ? {local_root: local.value, backup_root: backup.value} : null);
            const data = await response.json();
            if (!response.ok) {
                feedback.classList.add("is-error");
                feedback.textContent = translateUi(data.error || "Could not access the storage settings.");
                return;
            }
            render(data);
            feedback.classList.add("is-success");
            feedback.textContent = saving ? translateUi("Paths saved.") : "";
            feedback.hidden = !saving;
        } catch {
            feedback.classList.add("is-error");
            feedback.textContent = translateUi("Could not access the storage settings.");
        } finally {
            busy = false;
            form.removeAttribute("aria-busy");
            refresh.disabled = false;
            save.disabled = local.disabled = backup.disabled = !savedPaths;
            for (const button of choices) {
                button.disabled = !savedPaths || form.elements.namedItem(button.dataset.storageChoose).readOnly;
            }
        }
    }
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        void request(true);
    });
    refresh.addEventListener("click", () => void request(false));
    void request(false);
}

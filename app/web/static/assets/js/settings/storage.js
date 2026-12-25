/* Code version: v1.0.0 */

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
    const summary = form.querySelector("[data-storage-summary]");
    let loaded = false;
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
    }

    async function request(saving) {
        if (busy || (saving && !loaded)) return;
        busy = true;
        form.setAttribute("aria-busy", "true");
        save.disabled = refresh.disabled = local.disabled = backup.disabled = true;
        feedback.classList.remove("is-error", "is-success");
        feedback.hidden = false;
        feedback.textContent = translateUi(saving ? "Saving..." : "Loading");
        try {
            const response = await fetch(form.action, {
                method: saving ? "POST" : "GET",
                mode: "same-origin",
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                headers: {
                    "X-CSRF-Token": window.WORTHWARD_APP.security.investmentCsrfToken,
                    ...(saving ? {"Content-Type": "application/json"} : {}),
                },
                body: saving ? JSON.stringify({local_root: local.value, backup_root: backup.value}) : undefined,
            });
            const data = await response.json();
            if (!response.ok) {
                feedback.classList.add("is-error");
                feedback.textContent = translateUi(data.error || "Could not access the storage settings.");
                return;
            }
            render(data);
            loaded = true;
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
            save.disabled = local.disabled = backup.disabled = !loaded;
        }
    }
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        void request(true);
    });
    refresh.addEventListener("click", () => void request(false));
    void request(false);
}

import { useCallback, useEffect, useState } from "react";
import { clearBackupKeys, deleteBackupKey, getKeyPoolStatus, saveConfigKey } from "../api";
import { KEY_POOL_PROVIDERS } from "../types";
import type { KeyPoolStatus } from "../types";
import { useAdmin } from "../AdminContext";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";

export default function KeyPool() {
  const c = useBilingualCopy();
  const { notify } = useAdmin();
  const [status, setStatus] = useState<KeyPoolStatus>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await getKeyPoolStatus();
      setStatus(r || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : c("Gagal memuat kumpulan kunci", "Failed to load key pool"));
    } finally {
      setLoading(false);
    }
  }, [c]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (pid: string) => {
    setSavingId(pid);
    try {
      const val = (drafts[pid] ?? "").trim();
      if (!val) {
        if ((status[pid]?.length ?? 0) > 0 && !window.confirm(c(`Hapus semua kunci cadangan ${pid}?`, `Delete all ${pid} backup keys?`))) return;
        await clearBackupKeys(pid);
        notify(c(`Semua kunci cadangan ${pid} dihapus`, `All ${pid} backup keys deleted`), "s");
      } else {
        await saveConfigKey(`ai.backup_keys.${pid}`, val);
        notify(c(`Kunci cadangan ${pid} disimpan`, `Backup keys for ${pid} saved`), "s");
      }
      setOpenId(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : c("Gagal menyimpan", "Save failed"), "e");
    } finally {
      setSavingId(null);
    }
  };

  const removeKey = async (pid: string, index: number, prefix: string) => {
    if (!window.confirm(c(`Hapus kunci cadangan ${prefix} dari ${pid}?`, `Delete backup key ${prefix} from ${pid}?`))) return;
    const id = `${pid}:${index}`;
    setDeletingId(id);
    try {
      await deleteBackupKey(pid, index);
      notify(c(`Kunci cadangan ${pid} dihapus`, `Backup key for ${pid} deleted`), "s");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : c("Gagal menghapus kunci cadangan", "Failed to delete backup key"), "e");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="card" style={{ marginBottom: "0.875rem" }}>
      <div className="card-header-custom">
        <span>
          <span className="stat-badge badge-blue" style={{ marginRight: 6 }}>
            {c("kumpulan", "pool")}
          </span>
          {c("Kunci cadangan", "Backup key pool")}
        </span>
        <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{c("Kunci cadangan dipakai saat kunci utama terkena batas laju", "Backup keys are used when the primary key reaches a rate limit")}</span>
      </div>
      <div className="card-body-custom" style={{ padding: "0.5rem 1rem 1rem" }}>
        {loading && <div style={{ color: "var(--text-muted)", padding: "8px 0", fontSize: 12 }}>{c("Memuat…", "Loading…")}</div>}
        {!loading && error && <div className="alert alert-danger py-1 px-2 small mb-0">{error}</div>}
        {!loading && !error && KEY_POOL_PROVIDERS.map((provider) => {
          const keys = status[provider.id] || [];
          const available = keys.filter((key) => key.available).length;
          const total = keys.length;
          const badgeClass = total === 0 ? "kp-none" : available === 0 ? "kp-none" : available < total ? "kp-partial" : "kp-ok";

          return (
            <div className="kp-row" key={provider.id}>
              <div className="kp-label">
                {provider.icon} {provider.label}
              </div>
              <div className="kp-status">
                {total === 0 ? (
                  <span className="kp-badge kp-none">{c("Belum ada kunci cadangan", "No backup keys")}</span>
                ) : (
                  <>
                    <span className={`kp-badge ${badgeClass}`}>
                      {available}/{total} {c("tersedia", "available")}
                    </span>
                    {keys.map((key) => {
                      const id = `${provider.id}:${key.index}`;
                      return (
                        <span className="kp-key-entry" key={id}>
                          <span className="kp-key-chip">
                            {key.prefix} <em>{key.available ? c("aktif", "active") : `${key.available_in}d`}</em>
                          </span>
                          <button
                            type="button"
                            className="kp-key-delete"
                            disabled={deletingId === id}
                            onClick={() => void removeKey(provider.id, key.index, key.prefix)}
                            title={c("Hapus kunci cadangan", "Delete backup key")}
                            aria-label={c(`Hapus kunci cadangan ${key.prefix}`, `Delete backup key ${key.prefix}`)}
                          >
                            <i className={`bi ${deletingId === id ? "bi-hourglass-split" : "bi-trash3"}`} />
                          </button>
                        </span>
                      );
                    })}
                  </>
                )}
              </div>
              <button type="button" className="btn-sm" onClick={() => setOpenId(openId === provider.id ? null : provider.id)}>
                {c("Edit", "Edit")}
              </button>
              {openId === provider.id && (
                <div className="kp-edit">
                  <textarea
                    rows={4}
                    placeholder={c("Tempel kunci API cadangan, satu per baris", "Paste backup API keys, one per line")}
                    value={drafts[provider.id] ?? ""}
                    onChange={(event) => setDrafts((current) => ({ ...current, [provider.id]: event.target.value }))}
                  />
                  <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                    <button type="button" className="btn-sm primary" disabled={savingId === provider.id} onClick={() => void save(provider.id)}>
                      {savingId === provider.id ? c("Menyimpan…", "Saving…") : c("Simpan", "Save")}
                    </button>
                    <button type="button" className="btn-sm" onClick={() => setOpenId(null)}>
                      {c("Batal", "Cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

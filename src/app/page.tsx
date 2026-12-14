"use client";

import { Fragment, useState, useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import type { ComponentProps, SubmitEvent, RefObject } from "react";
import { generatePassword, PasswordConfig } from "@/lib/passwordGenerator";

const PASSGEN_SAFESET = "!@#$%&_.,{}[]/";
const OWASP_SAFESET = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

const DEFAULT_CONFIG: PasswordConfig = {
  length: 40,
  upper: [8, null],
  lower: [8, null],
  digits: [6, null],
  symbols: [6, 10],
  useSymbols: PASSGEN_SAFESET,
};

const CONFIG_KEY = "passgen-config";
const THEME_KEY = "passgen-theme";
const SAVED_KEY = "passgen-saved-configs";

const REMINDER_MINUTES = 5;

interface SavedConfig {
  name: string;
  config: PasswordConfig;
}

const storageListeners = new Set<() => void>();

function subscribeToStorage(listener: () => void): () => void {
  storageListeners.add(listener);
  return () => storageListeners.delete(listener);
}

function writeStored(key: string, value: string): void {
  localStorage.setItem(key, value);
  storageListeners.forEach((listener) => listener());
}

// Null during the prerender and hydration, so the first client render matches the HTML.
function useStored(key: string): string | null {
  return useSyncExternalStore(
    subscribeToStorage,
    () => localStorage.getItem(key),
    () => null
  );
}

function parseConfig(stored: string | null): PasswordConfig {
  if (!stored) {
    return DEFAULT_CONFIG;
  }

  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(stored) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function updateConfig(newConfig: PasswordConfig): void {
  writeStored(CONFIG_KEY, JSON.stringify(newConfig));
}

function sumMinimums(config: PasswordConfig): number {
  return config.upper[0] + config.lower[0] + config.digits[0] + config.symbols[0];
}

function validateConfig(config: PasswordConfig): string | null {
  if (config.length < 10) return "Length must be 10 or more";
  const mins = [config.upper[0], config.lower[0], config.digits[0], config.symbols[0]];
  if (mins.some((m) => m < 0)) return "Counts can't be negative";
  const totalMin = sumMinimums(config);
  if (totalMin > config.length) return `Minimums total ${totalMin}, length ${config.length}`;
  const checks = [
    { name: "UPPER",   tuple: config.upper },
    { name: "LOWER",   tuple: config.lower },
    { name: "DIGITS",  tuple: config.digits },
    { name: "SYMBOLS", tuple: config.symbols },
  ];
  for (const check of checks) {
    if (check.tuple[1] !== null && check.tuple[1] < check.tuple[0])
      return `${check.name} max is below its min`;
  }
  const cap = (t: [number, number | null]) => t[1] ?? Infinity;
  const otherMax = cap(config.upper) + cap(config.lower) + cap(config.digits);
  const totalMax = otherMax + cap(config.symbols);
  // Passwords never start with a symbol, so at least one other character is needed.
  if (otherMax === 0 || config.symbols[0] >= config.length) return "Needs a letter or digit";
  if (totalMax < config.length) return `Maximums total ${totalMax}, length ${config.length}`;
  if (!config.useSymbols && config.symbols[1] !== 0) return "Symbol set is empty";
  for (const char of config.useSymbols) {
    if (!OWASP_SAFESET.includes(char)) return `Symbol set can't include "${char}"`;
  }
  return null;
}

// Entries that no longer parse or validate are dropped rather than breaking the page.
function parseSaved(stored: string | null): SavedConfig[] {
  try {
    const saved: SavedConfig[] = JSON.parse(stored ?? "[]");
    return saved
      .map(({ name, config }) => ({ name: String(name), config: { ...DEFAULT_CONFIG, ...config } }))
      .filter(({ config }) => validateConfig(config) === null);
  } catch {
    return [];
  }
}

// Reads storage again first, so a save made in another tab is not overwritten.
function updateSaved(change: (saved: SavedConfig[]) => SavedConfig[]): void {
  writeStored(SAVED_KEY, JSON.stringify(change(parseSaved(localStorage.getItem(SAVED_KEY)))));
}

function formatConfigBar(config: PasswordConfig): string {
  const fmt = (t: [number, number | null]) =>
    t[1] === null ? `${t[0]},-` : `${t[0]},${t[1]}`;
  const charset =
    config.useSymbols === PASSGEN_SAFESET ? "safe"
    : config.useSymbols === OWASP_SAFESET ? "owasp"
    : "custom";
  return [
    `L=${config.length}`,
    `U=${fmt(config.upper)}`,
    `lc=${fmt(config.lower)}`,
    `#=${fmt(config.digits)}`,
    `$=${fmt(config.symbols)}`,
    `[${charset}]`,
  ].join("  ·  ");
}

function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); resolve(); }
    catch (e) { reject(e); }
    finally { document.body.removeChild(ta); }
  });
}

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ].map(pad).join("");
}

function downloadPasswords(passwords: string[]): void {
  const url = URL.createObjectURL(new Blob([passwords.join("\n") + "\n"], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${window.location.hostname}_passlist_${formatTimestamp(new Date())}.txt`;
  link.click();
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
}

function Modal({ title, className = "", children, ...props }: ComponentProps<"dialog"> & { title: string }) {
  return (
    <dialog
      className={`pg-modal ${className}`}
      aria-label={title}
      onMouseDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      {...props}
    >
      <form method="dialog" className="pg-modal-header">
        <span className="pg-modal-title">{title}</span>
        <button className="pg-close-btn" aria-label="Close">&times;</button>
      </form>
      {children}
    </dialog>
  );
}

function SavedConfigs({ ref, config, validationError }: {
  ref: RefObject<HTMLDialogElement | null>;
  config: PasswordConfig;
  validationError: string | null;
}) {
  const saved = parseSaved(useStored(SAVED_KEY));
  const [input, setInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const name = input.trim();
  const isSameName = (s: SavedConfig) => s.name.toLowerCase() === name.toLowerCase();
  const exists = saved.some(isSameName);

  const handleSave = (e: SubmitEvent) => {
    e.preventDefault();
    const entry = { name, config };
    updateSaved((all) =>
      all.some(isSameName) ? all.map((s) => (isSameName(s) ? entry : s)) : [...all, entry]
    );
    setInput("");
  };

  const handleApply = (chosen: PasswordConfig) => {
    updateConfig(chosen);
    ref.current?.close();
  };

  const handleDelete = (target: string) => {
    if (confirmDelete !== target) { setConfirmDelete(target); return; }
    updateSaved((all) => all.filter((s) => s.name !== target));
    setConfirmDelete(null);
  };

  return (
    <Modal ref={ref} title="SAVED CONFIGS" className="pg-drawer" onClose={() => setConfirmDelete(null)}>
      <div className={`pg-status${validationError ? " pg-status-error" : ""}`}>
        {validationError ?? `Current: ${formatConfigBar(config)}`}
      </div>
      <div className="pg-modal-body">
        <form className="pg-save-row" onSubmit={handleSave}>
          <input
            type="text"
            aria-label="Name for the current config"
            placeholder="name"
            maxLength={30}
            autoComplete="off"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="pg-input"
          />
          <button disabled={!name || validationError !== null} className="pg-btn pg-btn-sm">
            {exists ? "REPLACE" : "SAVE"}
          </button>
        </form>

        {saved.length === 0 && (
          <p className="pg-saved-empty">Name the current config and save it to reuse it later.</p>
        )}

        <ul className="pg-saved-list">
          {saved.map((s) => (
            <li key={s.name} className="pg-saved-item">
              <button
                onClick={() => handleApply(s.config)}
                aria-current={JSON.stringify(s.config) === JSON.stringify(config)}
                className="pg-saved-apply"
              >
                <span className="pg-label">{s.name}</span>
                <span className="pg-saved-summary">{formatConfigBar(s.config)}</span>
              </button>
              <button
                onClick={() => handleDelete(s.name)}
                onBlur={() => setConfirmDelete(null)}
                aria-label={confirmDelete === s.name ? `Confirm delete ${s.name}` : `Delete ${s.name}`}
                className={`pg-saved-delete${confirmDelete === s.name ? " pg-saved-confirm" : ""}`}
              >
                {confirmDelete === s.name ? "DELETE?" : "\u00d7"}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

export default function PassgenPage() {
  const config = parseConfig(useStored(CONFIG_KEY));
  const validationError = validateConfig(config);
  const theme = useStored(THEME_KEY) === "dark" ? "dark" : "light";
  const [passwords, setPasswords] = useState<string[]>([]);
  const [showCopied, setShowCopied] = useState(false);
  const [expandedPolicy, setExpandedPolicy] = useState<"privacy" | "terms" | null>(null);
  const [mounted, setMounted] = useState(false);
  const configDialog = useRef<HTMLDialogElement>(null);
  const savedDialog = useRef<HTMLDialogElement>(null);
  const reminderDialog = useRef<HTMLDialogElement>(null);
  const [reminderRestarts, restartReminder] = useReducer((n: number) => n + 1, 0);
  const hasPasswords = passwords.length > 0;

  useEffect(() => {
    setTimeout(() => setMounted(true), 50);
  }, []);

  // Compares clock times because a single long timeout pauses while the computer sleeps.
  useEffect(() => {
    if (!hasPasswords) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt < REMINDER_MINUTES * 60_000) return;
      clearInterval(timer);
      if (!reminderDialog.current?.open) reminderDialog.current?.showModal();
    }, 1000);
    return () => clearInterval(timer);
  }, [hasPasswords, reminderRestarts]);

  const toggleTheme = () => writeStored(THEME_KEY, theme === "light" ? "dark" : "light");

  const openConfig = () => configDialog.current?.showModal();

  const updateLimit = (
    key: "upper" | "lower" | "digits" | "symbols",
    bound: "min" | "max",
    input: HTMLInputElement
  ) => {
    if (input.validity.badInput) return;
    const [min, max] = config[key];
    const value = input.value === "" ? null : parseInt(input.value);
    updateConfig({ ...config, [key]: bound === "min" ? [value ?? 0, max] : [min, value] });
  };

  const handleGenerate = () => {
    if (validationError) { openConfig(); return; }
    const pwd = generatePassword(config);
    setPasswords([pwd, ...passwords]);
    restartReminder();
  };

  const handleFlush = () => setPasswords([]);

  const handleExport = () => {
    downloadPasswords(passwords);
    restartReminder();
  };

  const handleCopy = async (password: string) => {
    restartReminder();
    try {
      await copyToClipboard(password);
      setShowCopied(true);
      setTimeout(() => setShowCopied(false), 2000);
    } catch { /* */ }
  };

  return (
    <div className="pg-body" data-theme={theme}>
      {/* Saved Configs Toggle */}
      <button
        className="pg-corner-btn pg-corner-left"
        onClick={() => savedDialog.current?.showModal()}
        title="Saved configs"
        aria-label="Saved configs"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none">
          <path d="M5 2h14v20l-7-6-7 6z"/>
        </svg>
      </button>

      {/* Theme Toggle */}
      <button
        className="pg-corner-btn"
        onClick={toggleTheme}
        title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
      >
        {theme === "light" ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none">
            <path d="M9 3.5a7.5 7.5 0 0 0 5.5 12.93A7.5 7.5 0 1 1 9 3.5z"/>
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="5"/>
            <line x1="12" y1="1" x2="12" y2="3"/>
            <line x1="12" y1="21" x2="12" y2="23"/>
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
            <line x1="1" y1="12" x2="3" y2="12"/>
            <line x1="21" y1="12" x2="23" y2="12"/>
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
          </svg>
        )}
      </button>

      {/* Main Content */}
      <div className={`pg-main pg-content${mounted ? " pg-visible" : ""}`}>
        <h1 className="pg-title">PASSGEN</h1>
        <p className="pg-sub">secure password generation</p>

        <hr className="pg-divider" />

        {/* Action Buttons */}
        <div className="pg-actions">
          <button
            onClick={handleGenerate}
            className="pg-btn pg-btn-flex"
          >
            GENERATE
          </button>
          <button onClick={openConfig} className="pg-btn pg-btn-icon">
            CONFIG
          </button>
          <button
            onClick={handleFlush}
            disabled={!hasPasswords}
            className="pg-btn pg-btn-red pg-btn-icon"
          >
            FLUSH
          </button>
        </div>

        {/* Config Summary Bar */}
        <div className="pg-config-bar" onClick={openConfig}>
          {formatConfigBar(config)}
        </div>

        {/* Empty State */}
        {!hasPasswords && (
          <div className="pg-empty-state">
            <p>
              <span style={{ color: "var(--red)", fontWeight: 700 }}>Passgen</span> generates
              cryptographically secure passwords using hardware entropy via the Web Crypto API.
              All operations execute locally in your browser. No data is transmitted.
            </p>
            <p>
              Click <span style={{ fontWeight: 700 }}>GENERATE</span> to generate a password.
              Click any output to copy to your clipboard. Adjust parameters via{" "}
              <span style={{ fontWeight: 700 }}>CONFIG</span>. Use{" "}
              <span style={{ color: "var(--red)", fontWeight: 700 }}>FLUSH</span> to clear all
              generated passwords from memory.
            </p>
          </div>
        )}

        {/* Password hint and export */}
        {hasPasswords && (
          <div className="pg-list-header">
            <span className="pg-hint">click to copy</span>
            <button
              onClick={handleExport}
              className="pg-chip"
              title="Download the list as an unencrypted text file"
            >
              EXPORT
            </button>
          </div>
        )}

        {/* Password List */}
        <div className="pg-list">
          {passwords.map((pwd, idx) => (
            <div key={idx} onClick={() => handleCopy(pwd)} className="pg-password" title="Click to copy">
              {pwd}
            </div>
          ))}
        </div>
      </div>

      {/* Config Modal */}
      <Modal ref={configDialog} title="CONFIG" aria-describedby="pg-status">
        {/* Only errors are announced; the minimums change on every slider step */}
        <div id="pg-status" className={`pg-status${validationError ? " pg-status-error" : ""}`}>
          <span role="status">{validationError}</span>
          {!validationError && `Minimums use ${sumMinimums(config)} of ${config.length}`}
        </div>

        <div className="pg-modal-body">
          {/* Length slider */}
          <div>
            <div className="pg-length-row">
              <span className="pg-label">LENGTH</span>
              <span className="pg-length-value">{config.length}</span>
            </div>
            <input
              type="range"
              min="10"
              max="64"
              aria-label="Length"
              value={config.length}
              onChange={(e) => updateConfig({ ...config, length: parseInt(e.target.value) || 10 })}
            />
          </div>

          {/* Min/max fields */}
          <div className="pg-limits">
            <span />
            <span className="pg-sublabel">min</span>
            <span className="pg-sublabel">max</span>
            {(["upper", "lower", "digits", "symbols"] as const).map((key) => (
              <Fragment key={key}>
                <span className="pg-label">{key}</span>
                {(["min", "max"] as const).map((bound, i) => (
                  <input
                    key={bound}
                    type="number"
                    inputMode="numeric"
                    min="0"
                    aria-label={`${key} ${bound}`}
                    // A min of 0 shows as empty, so clearing the field doesn't refill it.
                    // A string, so React also rewrites equal numbers such as "012".
                    value={String((bound === "min" ? config[key][i] || "" : config[key][i]) ?? "")}
                    placeholder={bound === "min" ? "0" : "any"}
                    onChange={(e) => updateLimit(key, bound, e.target)}
                    onWheel={(e) => e.currentTarget.blur()}
                    className="pg-input"
                  />
                ))}
              </Fragment>
            ))}
          </div>

          {/* Symbol set */}
          <div>
            <div className="pg-charset-row">
              <span className="pg-label">SYMBOL SET</span>
              {[
                { label: "SAFE",  set: PASSGEN_SAFESET },
                { label: "OWASP", set: OWASP_SAFESET },
              ].map(({ label, set }) => (
                <button
                  key={label}
                  aria-pressed={config.useSymbols === set}
                  onClick={() => updateConfig({ ...config, useSymbols: set })}
                  className={`pg-chip ${config.useSymbols === set ? "pg-chip-active" : ""}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="text"
              aria-label="Symbol set"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              value={config.useSymbols}
              onChange={(e) => updateConfig({ ...config, useSymbols: e.target.value })}
              className="pg-input"
            />
          </div>

          <form method="dialog" className="pg-modal-actions">
            <button className="pg-btn pg-btn-sm pg-btn-flex">DONE</button>
            <button
              type="button"
              onClick={() => updateConfig(DEFAULT_CONFIG)}
              className="pg-btn pg-btn-red pg-btn-sm"
            >
              RESET
            </button>
          </form>
        </div>
      </Modal>

      {/* Saved Configs Panel */}
      <SavedConfigs ref={savedDialog} config={config} validationError={validationError} />

      {/* Unattended Passwords Reminder; globals.css hides the list while it is open */}
      <Modal
        ref={reminderDialog}
        title="PASSWORDS STILL LISTED"
        className="pg-reminder"
        aria-describedby="pg-reminder-text"
        onClose={restartReminder}
      >
        <div className="pg-modal-body">
          <div id="pg-reminder-text" className="pg-reminder-text">
            <p>
              Don&#39;t leave generated passwords on screen or unattended. Save the ones you need
              to your password manager, then clear the list.
            </p>
            <p>Exports are unencrypted text files. Delete them when you&#39;re done.</p>
          </div>
          <form method="dialog" className="pg-modal-actions pg-reminder-actions">
            <button className="pg-btn pg-btn-sm pg-btn-flex">KEEP</button>
            <button type="button" onClick={handleExport} className="pg-btn pg-btn-sm">
              EXPORT
            </button>
            <button onClick={handleFlush} className="pg-btn pg-btn-red pg-btn-sm">
              CLEAR
            </button>
          </form>
        </div>
      </Modal>

      {/* Toast */}
      {showCopied && <div className="pg-toast">COPIED</div>}

      {/* Footer */}
      <footer className="pg-footer">
        <div className="pg-footer-inner">
          <span className="pg-footer-links">
            <a href="https://www.unit03.net" target="_blank" rel="noopener noreferrer" className="pg-footer-link">
              NA-PARSE
            </a>
            <span className="pg-footer-sep">/</span>
            <a href="https://github.com/na-parse/passgen" target="_blank" rel="noopener noreferrer" className="pg-footer-link">
              PASSGEN-SOURCE
            </a>
          </span>

          <span className="pg-footer-license">MIT License</span>

          <div className="pg-footer-actions">
            <button
              onClick={() => setExpandedPolicy(expandedPolicy === "privacy" ? null : "privacy")}
              className="pg-policy-btn"
            >
              Privacy {expandedPolicy === "privacy" ? "▼" : "▶"}
            </button>
            <button
              onClick={() => setExpandedPolicy(expandedPolicy === "terms" ? null : "terms")}
              className="pg-policy-btn"
            >
              Terms {expandedPolicy === "terms" ? "▼" : "▶"}
            </button>
            <a href="https://github.com/na-parse" target="_blank" rel="noopener noreferrer" className="pg-github-link">
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
              </svg>
            </a>
          </div>
        </div>

        {/* Privacy Policy */}
        {expandedPolicy === "privacy" && (
          <div className="pg-policy-panel">
            <div className="pg-policy-title">PRIVACY POLICY</div>
            <p><strong>Open Source:</strong> This application is open source and publicly available on GitHub under the MIT License. You can review the code, fork it, and modify it as needed.</p>
            <p><strong>Client-Side Generation:</strong> All passwords are generated entirely in your browser using the Web Cryptography API. No passwords are transmitted to any server, stored remotely, or processed by third parties.</p>
            <p><strong>Configuration Storage:</strong> Your password generation settings and saved configs are stored only in your browser&#39;s localStorage. This data remains on your device and is never transmitted to any server.</p>
            <p><strong>Zero Tracking:</strong> This application contains no analytics, tracking pixels, cookies, or telemetry. We have no mechanism to identify you or track what you do with this tool.</p>
            <p><strong>Password Export:</strong> Exporting saves the current password list to your device as an unencrypted text file. The file is created in your browser and is never sent to any server. Delete it once you no longer need it.</p>
            <p><strong>External Resources:</strong> All fonts are self-hosted and served directly from this site. No external font services or third-party resources are loaded.</p>
            <p><strong>Your Security Responsibility:</strong> Back up generated passwords to your password manager immediately. Clear your browser history/cache if needed. Your security depends on your device and browser security.</p>
          </div>
        )}

        {/* Terms of Service */}
        {expandedPolicy === "terms" && (
          <div className="pg-policy-panel">
            <div className="pg-policy-title">TERMS OF SERVICE</div>
            <p><strong>MIT License:</strong> This software is licensed under the MIT License. View the full license on GitHub. You are free to use, modify, fork, and distribute this code under the MIT terms.</p>
            <p><strong>As-Is Disclaimer:</strong> This application is provided &#34;as-is&#34; without warranty of any kind, express or implied. We implement industry-standard cryptographic practices, but make no guarantees about password strength, randomness quality, or security.</p>
            <p><strong>No Liability:</strong> We are not liable for any damages, data loss, security breaches, or access loss resulting from your use of this application. You assume all risk when using this tool.</p>
            <p><strong>Your Responsibility:</strong> You are responsible for managing and securing generated passwords. Immediately save passwords to your password manager. We have no ability to recover lost passwords.</p>
            <p><strong>Ethical Use:</strong> Use this tool only for legitimate password generation. Do not use it for unauthorized access, system abuse, or any malicious purpose.</p>
            <p><strong>Security Disclosure:</strong> If you discover a security vulnerability, please report it responsibly to the maintainers on GitHub rather than public disclosure.</p>
          </div>
        )}
      </footer>
    </div>
  );
}

import type { ComponentChildren, JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { formatMoney } from '../core/money';

export const Icon = {
  upload: (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm4 18H6V4h7v5h5v11zM8 15h3v4h2v-4h3l-4-4-4 4z" /></svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.71 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.05.31-.08.64-.08.94s.02.63.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.48.48 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z" /></svg>
  ),
  back: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" /></svg>,
  left: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z" /></svg>,
  right: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" /></svg>,
  edit: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" /></svg>,
  plus: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" /></svg>,
  warn: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" /></svg>,
  info: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" /></svg>,
  ok: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" /></svg>,
};

export function TopBar(props: { title: string; onBack?: () => void; children?: ComponentChildren }) {
  return (
    <header class="topbar">
      {props.onBack && <button class="icon-btn" aria-label="Назад" onClick={props.onBack}>{Icon.back}</button>}
      <h1>{props.title}</h1>
      <div class="topbar-actions">{props.children}</div>
    </header>
  );
}

export const Money = (p: { minor: number; currency?: string; cents?: boolean; plus?: boolean; class?: string }) => (
  <span class={`money ${p.class ?? ''}`}>{formatMoney(p.minor, p.currency, { cents: p.cents, plus: p.plus })}</span>
);

export function Row(p: { label: string; hint?: string; value?: number | null; strong?: boolean; color?: string; onClick?: () => void; trailing?: ComponentChildren }) {
  const content = (
    <>
      <div class="row-text">
        <div class={p.strong ? 'row-label strong' : 'row-label'}>{p.label}</div>
        {p.hint && <div class="small">{p.hint}</div>}
      </div>
      {p.value === null ? <span class="muted">нет данных</span> : p.value !== undefined && <Money minor={p.value} class={`${p.strong ? 'strong' : ''} ${p.color ?? ''}`} />}
      {p.trailing}
    </>
  );
  return p.onClick ? <button class="row row-btn" onClick={p.onClick}>{content}</button> : <div class="row">{content}</div>;
}

export function Banner(p: { kind: 'info' | 'warn' | 'error' | 'ok'; title?: string; children: ComponentChildren; action?: [string, () => void] }) {
  const label = { info: 'Информация', warn: 'Внимание', error: 'Ошибка', ok: 'Готово' }[p.kind];
  return (
    <div class={`banner banner-${p.kind}`} role={p.kind === 'error' ? 'alert' : undefined}>
      <span class="banner-icon" aria-label={label}>{p.kind === 'ok' ? Icon.ok : p.kind === 'info' ? Icon.info : Icon.warn}</span>
      <div>
        {p.title && <div class="strong">{p.title}</div>}
        <div>{p.children}</div>
        {p.action && <button class="link" onClick={p.action[1]}>{p.action[0]}</button>}
      </div>
    </div>
  );
}

export function Progress(p: { value: number; danger?: boolean; label: string }) {
  const v = Math.max(0, Math.min(1, p.value));
  return (
    <div class="progress" role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <div class={p.danger ? 'progress-bar danger' : 'progress-bar'} style={{ width: `${v * 100}%` }} />
    </div>
  );
}

export function Modal(p: { title: string; onClose: () => void; children: ComponentChildren; actions?: ComponentChildren }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.onClose]);
  return (
    <div class="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div class="modal" role="dialog" aria-modal="true" aria-label={p.title}>
        <h2>{p.title}</h2>
        <div class="modal-body">{p.children}</div>
        {p.actions && <div class="modal-actions">{p.actions}</div>}
      </div>
    </div>
  );
}

export function Choice(p: { options: [string, string][]; selected: string | null; onSelect: (v: string) => void; name: string }) {
  return (
    <div class="choices" role="radiogroup">
      {p.options.map(([v, label]) => (
        <label class="choice" key={v}>
          <input type="radio" name={p.name} checked={p.selected === v} onChange={() => p.onSelect(v)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

export const Field = (p: { label: string; children: ComponentChildren; hint?: string; error?: string | null }) => (
  <label class="field">
    <span class="field-label">{p.label}</span>
    {p.children}
    {p.error ? <span class="field-error">{p.error}</span> : p.hint && <span class="small">{p.hint}</span>}
  </label>
);

export type InputEvent = JSX.TargetedEvent<HTMLInputElement, Event>;

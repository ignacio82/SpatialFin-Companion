/**
 * Copy text to the clipboard, with a synchronous execCommand fallback for
 * non-secure HTTP LAN origins (e.g. http://192.168.x.x:1982) where
 * navigator.clipboard is unavailable.
 */
function legacyCopy(text) {
  if (typeof document === 'undefined' || !document.body) return false;
  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.cssText = 'position:fixed;inset-block-start:0;inset-inline-start:0;opacity:0;pointer-events:none';
  document.body.append(field);
  field.focus?.({ preventScroll: true });
  field.select?.();
  field.setSelectionRange?.(0, field.value.length);
  try {
    return Boolean(typeof document.execCommand === 'function' && document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    field.remove?.();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

export async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  if (!value) return false;

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function' &&
    (typeof window === 'undefined' || window.isSecureContext !== false)
  ) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to legacyCopy if Async Clipboard rejects
    }
  }

  return legacyCopy(value);
}

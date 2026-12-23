/** The one page a LAN visitor sees before signing in. Self-contained: no script, no external asset. */
export function signInPage(message: string | null): string {
  const alert = message ? `<p id="error" role="alert">${message}</p>` : '';
  const described = message ? ' aria-describedby="error" aria-invalid="true"' : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Sign in · privacy-screen</title>
<style>
:root{--bg:#0d1117;--surface:#151b23;--field:#1b232e;--border:#5b6777;--text:#e9eef5;--dim:#aeb9c6;--danger:#f76d6d;--acc:#37d39a;--ink:#04201a}
@media (prefers-color-scheme:light){:root{--bg:#f4f6f9;--surface:#fff;--field:#fff;--border:#7b8794;--text:#161c24;--dim:#4d5763;--danger:#c4393f;--acc:#0a7a4f;--ink:#fff}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--text);font:16px/1.5 "IBM Plex Sans",system-ui,sans-serif}
main{width:100%;max-width:380px;padding:28px;background:var(--surface);border-radius:14px}
h1{margin:0 0 4px;font-size:21px;line-height:1.3}
p{margin:0 0 20px;color:var(--dim)}
label{display:block;margin-bottom:6px;font-weight:600}
input{width:100%;padding:11px 12px;border:1px solid var(--border);border-radius:9px;background:var(--field);color:var(--text);font:16px ui-monospace,Menlo,monospace}
button{width:100%;margin-top:14px;padding:12px;border:0;border-radius:9px;background:var(--acc);color:var(--ink);font:600 16px system-ui,sans-serif;cursor:pointer}
input:focus-visible,button:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
#error{margin:10px 0 0;color:var(--danger)}
</style>
</head>
<body>
<main>
<h1>privacy-screen</h1>
<p>Enter the passcode from the machine running it.</p>
<form method="post" action="/lan/sign-in">
<label for="passcode">Passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" required autofocus${described}>
${alert}
<button type="submit">Sign in</button>
</form>
</main>
</body>
</html>
`;
}

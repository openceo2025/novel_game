import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../authContext.js';
import { Field, Spinner, ErrorBox } from '../ui/ui.jsx';

function Brand() {
  return (
    <div className="brand-big">
      <img src="/favicon.svg" alt="" width="44" height="44" />
      <div>
        <div className="brand-title">Novel Game Studio</div>
        <div className="brand-sub">設定・シナリオ・分岐・公開までをひとつに</div>
      </div>
    </div>
  );
}

function safeNext(n) {
  return n && n.startsWith('/') && !n.startsWith('//') ? n : '/';
}

export function LoginPage() {
  const { user, setUser, config } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [email, setEmail] = useState(sp.get('email') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(sp.get('next'));
  useEffect(() => { if (user) nav(next, { replace: true }); }, [user, nav, next]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/login', { email, password }, { allow401: true });
      setUser(r.user);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="center-page">
      <form className="card narrow auth-card" onSubmit={submit}>
        <Brand />
        <h1>ログイン</h1>
        <ErrorBox error={error} />
        <Field label="メールアドレス"><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="パスワード"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'ログイン中…' : 'ログイン'}</button>
        <div className="auth-links">
          {config?.allowSignup ? <Link to={`/register?next=${encodeURIComponent(next)}`}>アカウントを作成</Link> : <span className="muted">新規登録は招待されたメンバーのみ可能です</span>}
        </div>
      </form>
    </div>
  );
}

export function RegisterPage({ invite, inviteToken }) {
  const { user, setUser, config } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [form, setForm] = useState({ email: invite?.email || '', name: '', password: '', password2: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(sp.get('next'));
  useEffect(() => { if (user && !invite) nav(next, { replace: true }); }, [user, nav, next, invite]);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.password2) return setError(new Error('確認用パスワードが一致しません'));
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/register', { email: form.email, name: form.name, password: form.password, inviteToken });
      setUser(r.user);
      nav(r.projectId ? `/p/${r.projectId}` : next, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  if (!invite && config && !config.allowSignup) {
    return (
      <div className="center-page"><div className="card narrow"><Brand /><p>現在、新規登録は招待されたメンバーのみ可能です。管理者から届いた招待リンクを開いてください。</p><Link to="/login">ログインへ</Link></div></div>
    );
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className={invite ? '' : 'center-page'}>
      <form className={invite ? 'auth-inline' : 'card narrow auth-card'} onSubmit={submit}>
        {!invite && <Brand />}
        <h1>{invite ? 'アカウントを作成して参加' : 'アカウント作成'}</h1>
        <ErrorBox error={error} />
        <Field label="メールアドレス"><input type="email" autoComplete="email" value={form.email} onChange={set('email')} readOnly={Boolean(invite)} required /></Field>
        <Field label="表示名" hint="他のメンバーに表示される名前です"><input value={form.name} onChange={set('name')} maxLength={50} required /></Field>
        <Field label="パスワード" hint="8文字以上"><input type="password" autoComplete="new-password" value={form.password} onChange={set('password')} minLength={8} required /></Field>
        <Field label="パスワード（確認）"><input type="password" autoComplete="new-password" value={form.password2} onChange={set('password2')} minLength={8} required /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? '作成中…' : invite ? '登録して参加する' : '登録する'}</button>
        {!invite && <div className="auth-links"><Link to="/login">ログインはこちら</Link></div>}
      </form>
    </div>
  );
}

export function InvitePage() {
  const { token } = useParams();
  const { user, loading, logout } = useAuth();
  const nav = useNavigate();
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/invites/${token}`).then((r) => setInvite(r.invite), setError);
  }, [token]);

  const accept = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/invites/${token}/accept`);
      nav(`/p/${r.projectId}`, { replace: true });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (loading || (!invite && !error)) return <Spinner />;
  return (
    <div className="center-page">
      <div className="card narrow auth-card">
        <Brand />
        {error && !invite ? (
          <>
            <ErrorBox error={error} />
            <Link to="/">ホームへ</Link>
          </>
        ) : (
          <>
            <h1>制作メンバーへの招待</h1>
            <div className="invite-box">
              <div><b>{invite.invitedByName}</b> さんから</div>
              <div className="invite-title">「{invite.projectTitle}」</div>
              <div>の <b>{invite.roleLabel}</b> として招待されています。</div>
              <div className="muted">宛先: {invite.email}</div>
            </div>
            <ErrorBox error={error} />
            {user ? (
              user.email.toLowerCase() === invite.email.toLowerCase() ? (
                <button className="btn btn-primary btn-block" onClick={accept} disabled={busy}>招待を受けて参加する</button>
              ) : (
                <div className="banner banner-warn">
                  <span>現在 {user.email} でログインしています。招待先（{invite.email}）のアカウントでログインし直してください。</span>
                  <button className="btn btn-sm" onClick={logout}>ログアウト</button>
                </div>
              )
            ) : invite.hasAccount ? (
              <Link className="btn btn-primary btn-block" to={`/login?email=${encodeURIComponent(invite.email)}&next=${encodeURIComponent(`/invite/${token}`)}`}>ログインして参加する</Link>
            ) : (
              <RegisterPage invite={invite} inviteToken={token} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

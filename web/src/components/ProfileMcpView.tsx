import React, { useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  Terminal,
  Trash2,
  Plus,
  AlertCircle,
  CheckCircle2,
  LogOut
} from 'lucide-react';
import {
  apiFetch,
  getMcpEndpointUrl,
  type ApiTokenInfo,
  type DietType,
  type UserProfile
} from '../api';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = [
  { key: 'peanut', label: 'Peanut' },
  { key: 'tree_nut', label: 'Tree nut' },
  { key: 'dairy', label: 'Dairy' },
  { key: 'gluten', label: 'Gluten' },
  { key: 'soy', label: 'Soy' },
  { key: 'egg', label: 'Egg' },
  { key: 'shellfish', label: 'Shellfish' }
] as const;

type ProfileDietChoice = 'all' | 'veg' | 'vegan' | 'egg' | 'nonveg' | 'jain';

const DIET_CARDS: Array<{ id: ProfileDietChoice; apiDiet: DietType; title: string; subtitle: string }> = [
  { id: 'all', apiDiet: 'nonveg', title: 'All cuisines', subtitle: 'No dietary restriction; allergies still blocked' },
  { id: 'veg', apiDiet: 'veg', title: 'Vegetarian', subtitle: 'No meat, fish, or eggs' },
  { id: 'vegan', apiDiet: 'vegan', title: 'Vegan', subtitle: 'No meat, fish, eggs, or dairy' },
  { id: 'egg', apiDiet: 'egg', title: 'Eggetarian', subtitle: 'Veg plus egg dishes' },
  { id: 'nonveg', apiDiet: 'nonveg', title: 'Non-vegetarian', subtitle: 'Includes meat, fish, and eggs' },
  { id: 'jain', apiDiet: 'jain', title: 'Jain', subtitle: 'Pure veg, Jain-friendly only' }
];

const MCP_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order'
];

export function ProfileMcpView({
  user,
  tokens,
  onUserUpdated,
  onTokensChanged,
  onNotify,
  onLogout
}: {
  user: UserProfile;
  tokens: ApiTokenInfo[];
  onUserUpdated: (u: UserProfile) => void;
  onTokensChanged: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', msg: string) => void;
  onLogout: () => Promise<void>;
}) {
  const initialDietChoice: ProfileDietChoice = user.diet === 'nonveg' ? 'all' : user.diet;
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [dietChoice, setDietChoice] = useState<ProfileDietChoice>(initialDietChoice);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budgetInr, setBudgetInr] = useState(
    user.budgetPaise ? String(Math.round(user.budgetPaise / 100)) : ''
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tokenName, setTokenName] = useState('MCP Client');
  const [creatingToken, setCreatingToken] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [newTokenId, setNewTokenId] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);

  const selectedDietObj = DIET_CARDS.find((d) => d.id === dietChoice) ?? DIET_CARDS[0];

  const selectNoAllergies = () => {
    setAllergens([]);
  };

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          city,
          address,
          diet: selectedDietObj.apiDiet,
          allergens,
          budget_inr: budgetInr.trim() ? Number(budgetInr) : null
        })
      });
      onUserUpdated(res.user);
      const msg = 'Preferences saved. Safety filters apply immediately.';
      setNotice(msg);
      onNotify('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save profile.';
      setError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const createToken = async () => {
    setError(null);
    setCreatingToken(true);
    try {
      const res = await apiFetch<{ token: { id: string; token: string } }>('/api/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: tokenName.trim() || 'MCP Client' })
      });
      setNewToken(res.token.token);
      setNewTokenId(res.token.id);
      await onTokensChanged();
      onNotify('success', 'Bearer token generated. Copy it now — shown only once.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create token.';
      setError(msg);
      onNotify('error', msg);
    } finally {
      setCreatingToken(false);
    }
  };

  const revokeToken = async (id: string) => {
    try {
      await apiFetch(`/api/tokens/${id}`, { method: 'DELETE' });
      if (id === newTokenId) {
        setNewToken(null);
        setNewTokenId(null);
        setCopiedToken(false);
      }
      await onTokensChanged();
      onNotify('info', 'Token revoked.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to revoke token.';
      setError(msg);
      onNotify('error', msg);
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: getMcpEndpointUrl(),
          headers: {
            Authorization: `Bearer ${newToken ?? '<YOUR_BEARER_TOKEN>'}`
          }
        }
      }
    },
    null,
    2
  );

  return (
    <div className="tg-page-scroll">
      <div className="tg-page-inner">
        {/* Profile Preferences */}
        <section className="tg-card">
          <div className="tg-card-head">
            <span className="tg-card-icon green"><ShieldCheck size={18} /></span>
            <div>
              <h3>Personal &amp; Dietary Safety Profile</h3>
              <p>Enforced deterministically across Genie Chat, REST API, and MCP tools.</p>
            </div>
          </div>

          {notice && (
            <div className="tg-alert tg-alert-ok">
              <CheckCircle2 size={15} /> {notice}
            </div>
          )}
          {error && (
            <div className="tg-alert tg-alert-error">
              <AlertCircle size={15} /> {error}
            </div>
          )}

          <form onSubmit={(e) => void saveProfile(e)}>
            <div className="tg-form-row">
              <div className="tg-field">
                <label htmlFor="prof-name">Full Name</label>
                <input
                  id="prof-name"
                  className="tg-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="tg-field">
                <label htmlFor="prof-city">City</label>
                <select
                  id="prof-city"
                  className="tg-select"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="tg-form-row">
              <div className="tg-field">
                <label htmlFor="prof-address">Delivery Address</label>
                <input
                  id="prof-address"
                  className="tg-input"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, area, landmark"
                />
              </div>
              <div className="tg-field">
                <label htmlFor="prof-budget">Default Budget Cap (₹, optional)</label>
                <input
                  id="prof-budget"
                  className="tg-input"
                  type="number"
                  min="50"
                  value={budgetInr}
                  onChange={(e) => setBudgetInr(e.target.value)}
                  placeholder="e.g. 400"
                />
              </div>
            </div>

            <div className="tg-field">
              <label>Dietary Policy</label>
              <div className="tg-diet-grid">
                {DIET_CARDS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`tg-diet-card ${dietChoice === d.id ? 'active' : ''}`}
                    aria-pressed={dietChoice === d.id}
                    onClick={() => setDietChoice(d.id)}
                  >
                    <strong>{d.title}</strong>
                    <span>{d.subtitle}</span>
                  </button>
                ))}
              </div>
              {dietChoice === 'vegan' && (
                <p className="tg-field-hint">
                  Vegan automatically excludes meat, fish, egg, and dairy even when Allergens is set to None.
                </p>
              )}
            </div>

            <div className="tg-field">
              <label>Blocked Allergens (Fail-Closed)</label>
              <div className="tg-chip-grid" role="group" aria-label="Blocked allergens">
                <button
                  type="button"
                  className={`tg-toggle-chip ${allergens.length === 0 ? 'selected-none' : ''}`}
                  aria-pressed={allergens.length === 0}
                  onClick={selectNoAllergies}
                >
                  None
                </button>
                {ALLERGEN_OPTIONS.map((a) => (
                  <button
                    type="button"
                    key={a.key}
                    className={`tg-toggle-chip ${allergens.includes(a.key) ? 'selected' : ''}`}
                    aria-pressed={allergens.includes(a.key)}
                    onClick={() => toggleAllergen(a.key)}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
              <p className="tg-field-hint">
                {allergens.length === 0
                  ? 'No known allergies selected. Selecting any allergen clears None.'
                  : `Blocking: ${allergens.map((a) => a.replace('_', ' ')).join(', ')}. Enforced independently of your diet.`}
              </p>
            </div>

            <button className="tg-btn tg-btn-primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save Preferences'}
            </button>
          </form>
        </section>

        {/* Developer MCP Integration */}
        <section className="tg-card tg-dev-card">
          <div className="tg-card-head">
            <span className="tg-card-icon orange"><Terminal size={18} /></span>
            <div>
              <h3>Developer · MCP v2 Integration</h3>
              <p>
                Model Context Protocol (Streamable HTTP) lets external AI clients like Claude Desktop or MCP Inspector safely call your Twiggy Genie account.
              </p>
            </div>
          </div>

          <div className="tg-mcp-meta">
            <div>
              <span className="tg-meta-label">Endpoint</span>
              <code>{getMcpEndpointUrl()}</code>
            </div>
            <div>
              <span className="tg-meta-label">Auth Storage</span>
              <span>SHA-256 hashed Bearer tokens</span>
            </div>
          </div>

          <div className="tg-tool-pills">
            {MCP_TOOLS.map((t) => (
              <span key={t} className="tg-tool-pill">{t}</span>
            ))}
          </div>

          <div className="tg-token-create">
            <input
              className="tg-input"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="Token label (e.g. Claude Desktop)"
              aria-label="Token label"
            />
            <button
              type="button"
              className="tg-btn tg-btn-primary"
              disabled={creatingToken}
              onClick={() => void createToken()}
            >
              <Plus size={15} /> {creatingToken ? 'Generating…' : 'Generate Token'}
            </button>
          </div>

          {newToken && (
            <div className="tg-reveal-box">
              <div className="tg-reveal-head">
                <KeyRound size={15} />
                <strong>Copy now — this token is revealed only once</strong>
              </div>
              <div className="tg-reveal-row">
                <code>{newToken}</code>
                <button
                  type="button"
                  className="tg-btn tg-btn-secondary tg-btn-sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(newToken);
                    setCopiedToken(true);
                    setTimeout(() => setCopiedToken(false), 1600);
                  }}
                >
                  {copiedToken ? <Check size={13} /> : <Copy size={13} />}
                  {copiedToken ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {tokens.length > 0 && (
            <div className="tg-token-list">
              <div className="tg-meta-label" style={{ marginBottom: 8 }}>Issued Tokens</div>
              {tokens.map((t) => (
                <div key={t.id} className="tg-token-row">
                  <div>
                    <strong>{t.name}</strong>{' '}
                    <code>{t.prefix}…</code>
                  </div>
                  {t.revokedAt ? (
                    <span className="tg-pill tg-pill-red">Revoked</span>
                  ) : (
                    <button
                      type="button"
                      className="tg-btn tg-btn-danger tg-btn-sm"
                      onClick={() => void revokeToken(t.id)}
                    >
                      <Trash2 size={13} /> Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="tg-code-wrap">
            <div className="tg-code-head">
              <span>MCP Client Configuration</span>
              <button
                type="button"
                className="tg-btn tg-btn-ghost-light tg-btn-sm"
                onClick={() => {
                  void navigator.clipboard.writeText(mcpSnippet);
                  setCopiedConfig(true);
                  setTimeout(() => setCopiedConfig(false), 1600);
                }}
              >
                {copiedConfig ? <Check size={13} /> : <Copy size={13} />}
                {copiedConfig ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="tg-code-box">{mcpSnippet}</pre>
          </div>
        </section>

        {/* Account Session Action (always accessible, especially on mobile where sidebar is hidden) */}
        <section className="tg-card tg-account-card">
          <div>
            <strong>Signed in as {user.email}</strong>
            <p className="tg-field-hint" style={{ marginTop: 2 }}>
              Sign out clears your browser session cookie and CSRF token safely.
            </p>
          </div>
          <button
            type="button"
            className="tg-btn tg-btn-danger"
            onClick={() => void onLogout()}
          >
            <LogOut size={15} /> Sign out
          </button>
        </section>
      </div>
    </div>
  );
}

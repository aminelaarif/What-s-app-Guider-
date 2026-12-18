// M0 status page: proves the browser → Vite proxy → Express → PostgreSQL/Redis
// chain works. It is replaced by the real dashboard shell in M2.
import { useCallback, useEffect, useState } from 'react';
import { CircleCheck, CircleX, Database, LoaderCircle, RefreshCw, Server, Zap } from 'lucide-react';

const CHECKS = [
  { key: 'api', label: 'API', description: 'Express backend', icon: Server },
  { key: 'db', label: 'Database', description: 'PostgreSQL', icon: Database },
  { key: 'redis', label: 'Redis', description: 'Queues and cache', icon: Zap },
];

export default function App() {
  const [health, setHealth] = useState(null); // null = loading
  const [checkedAt, setCheckedAt] = useState(null);

  const refresh = useCallback(async () => {
    setHealth(null);
    try {
      const res = await fetch('/api/v1/health');
      const body = await res.json();
      setHealth({ api: 'ok', db: body.db, redis: body.redis });
    } catch {
      // The API itself didn't answer, so we can't know the state of the others.
      setHealth({ api: 'down', db: 'unknown', redis: 'unknown' });
    }
    setCheckedAt(new Date());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <header className="mb-8">
        <p className="text-sm font-medium text-emerald-700">Milestone M0</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">System status</h1>
        <p className="mt-2 text-sm text-slate-600">
          Checks that the dashboard can reach the backend, and that the backend can reach its database and Redis.
        </p>
      </header>

      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {CHECKS.map(({ key, label, description, icon: Icon }) => (
          <li key={key} className="flex items-center gap-4 px-4 py-3">
            <Icon className="size-5 text-slate-400" aria-hidden />
            <div className="flex-1">
              <p className="text-sm font-medium">{label}</p>
              <p className="text-xs text-slate-500">{description}</p>
            </div>
            <StatusBadge state={health?.[key]} />
          </li>
        ))}
      </ul>

      <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
        <span>{checkedAt ? `Last checked ${checkedAt.toLocaleTimeString()}` : 'Checking…'}</span>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="size-4" aria-hidden />
          Check again
        </button>
      </div>
    </main>
  );
}

function StatusBadge({ state }) {
  if (state === undefined) {
    return <LoaderCircle className="size-5 animate-spin text-slate-400" aria-label="Checking" />;
  }
  if (state === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
        <CircleCheck className="size-3.5" aria-hidden /> Healthy
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
      <CircleX className="size-3.5" aria-hidden /> {state === 'unknown' ? 'Unknown' : 'Down'}
    </span>
  );
}

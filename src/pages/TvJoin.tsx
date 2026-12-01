// One-step TV link: …/#/tv/CODE joins the tournament on this screen and opens TV mode.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import { Spinner } from '../components/ui';

export default function TvJoin() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [err, setErr] = useState('');
  useEffect(() => {
    (async () => {
      try {
        await backend.init();
        const m = await backend.join(code.trim().toUpperCase());
        memberships.save(m);
        nav(`/t/${m.id}/tv`, { replace: true });
      } catch (e: any) { setErr(e.message); }
    })();
  }, [code]);
  if (!err) return <Spinner />;
  return (
    <div className="board-bg flex min-h-screen flex-col items-center justify-center p-6 text-center">
      <p className="text-xl text-flight-400">{err}</p>
      <Link to="/" className="mt-4 text-oche-400 underline">Go to the home page</Link>
    </div>
  );
}

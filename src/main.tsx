import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import { Providers, Spinner } from './components/ui';
import { KioskGuard } from './components/KioskGuard';
import Home from './pages/Home';
const CreateTournament = lazy(() => import('./pages/CreateTournament'));
import TournamentLayout from './pages/TournamentLayout';
import Scorer from './pages/Scorer';
const Players = lazy(() => import('./pages/Players'));
const PlayerProfile = lazy(() => import('./pages/Players').then((x) => ({ default: x.PlayerProfile })));
const TvMode = lazy(() => import('./pages/TvMode'));
const TvJoin = lazy(() => import('./pages/TvJoin'));
const Rankings = lazy(() => import('./pages/Rankings'));
const CommandCentre = lazy(() => import('./pages/CommandCentre'));
const Kiosk = lazy(() => import('./pages/Kiosk'));
const QuickGame = lazy(() => import('./pages/QuickGame'));
const QuickStart = lazy(() => import('./pages/QuickGame').then((x) => ({ default: x.QuickStart })));
const BoardPair = lazy(() => import('./pages/Kiosk').then((x) => ({ default: x.BoardPair })));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Providers>
      <HashRouter>
        <KioskGuard />
        <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={<CreateTournament />} />
          <Route path="/join/:code" element={<Home />} />
          <Route path="/players" element={<Players />} />
          <Route path="/players/:pid" element={<PlayerProfile />} />
          <Route path="/t/:id/match/:mid" element={<Scorer />} />
          <Route path="/t/:id/tv" element={<TvMode />} />
          <Route path="/tv/:code" element={<TvJoin />} />
          <Route path="/rankings" element={<Rankings />} />
          <Route path="/t/:id/control" element={<CommandCentre />} />
          <Route path="/board/:code/:board" element={<BoardPair />} />
          <Route path="/quick" element={<QuickGame />} />
          <Route path="/q/:id" element={<QuickStart />} />
          <Route path="/t/:id/board/:board" element={<Kiosk />} />
          <Route path="/t/:id/*" element={<TournamentLayout />} />
        </Routes>
        </Suspense>
      </HashRouter>
    </Providers>
  </React.StrictMode>,
);

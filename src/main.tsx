import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import { Providers } from './components/ui';
import Home from './pages/Home';
import CreateTournament from './pages/CreateTournament';
import TournamentLayout from './pages/TournamentLayout';
import Scorer from './pages/Scorer';
import Players, { PlayerProfile } from './pages/Players';
import TvMode from './pages/TvMode';
import TvJoin from './pages/TvJoin';
import Rankings from './pages/Rankings';
import CommandCentre from './pages/CommandCentre';
import Kiosk, { BoardPair, KioskGuard } from './pages/Kiosk';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Providers>
      <HashRouter>
        <KioskGuard />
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
          <Route path="/t/:id/board/:board" element={<Kiosk />} />
          <Route path="/t/:id/*" element={<TournamentLayout />} />
        </Routes>
      </HashRouter>
    </Providers>
  </React.StrictMode>,
);

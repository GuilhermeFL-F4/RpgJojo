import { Loader2 } from 'lucide-react';
import { EntryScreen } from './features/auth/EntryScreen';
import { LobbyShell } from './components/LobbyShell';
import { RoomProvider, useRoom } from './store/RoomContext';

function AppContent() {
  const { session, snapshot, isBootstrapping } = useRoom();

  if (isBootstrapping) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-3 bg-zinc-950 text-zinc-300">
        <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
        <p className="text-sm">Reconectando à mesa...</p>
      </main>
    );
  }

  if (!session || !snapshot) {
    return <EntryScreen />;
  }

  return <LobbyShell />;
}

export default function App() {
  return (
    <RoomProvider>
      <AppContent />
    </RoomProvider>
  );
}
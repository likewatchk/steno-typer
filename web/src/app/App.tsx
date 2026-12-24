import { useApp } from './store.ts'
import HomeShell from './HomeShell.tsx'
import FreePractice from '../features/typing/FreePractice.tsx'
import SjPractice from '../features/sorijava/SjPractice.tsx'

export default function App() {
  const screen = useApp((s) => s.screen)

  switch (screen.name) {
    case 'home':
      return <HomeShell />
    case 'free':
      return <FreePractice />
    case 'sjPractice':
      return <SjPractice config={screen.config} exam={screen.exam} />
  }
}

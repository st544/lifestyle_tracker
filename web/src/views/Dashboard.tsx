import { useStore } from '../data/StoreContext';
import { ReadinessCard } from '../components/ReadinessCard';
import { WellnessCard } from '../components/WellnessCard';
import { WeekSection } from '../components/WeekSection';

/**
 * Landing view: Training Readiness + Wellness cards (each with a day
 * stepper), then the full "This Week" mirror (week navigator + load bar +
 * averages + ACWR + activity + counts + session lists).
 */
export function Dashboard() {
  const { store, derived } = useStore();
  if (!store || !derived) return null;

  return (
    <div className="dashboard">
      <div className="dashboard__top">
        <ReadinessCard store={store} />
        <WellnessCard store={store} derived={derived} />
      </div>
      <WeekSection store={store} />
    </div>
  );
}

import { memo } from 'react';
import { ArrivalCard } from './ArrivalCard';
import { ArrivalCardFrame } from './ArrivalCardFrame';
import { useHomeArrival } from './use-home-arrival';

/** Right under Home's bar: the climber is at a board that is not the one in it. */
export const HomeArrivalCard = memo(function HomeArrivalCard() {
  const arrival = useHomeArrival();
  return arrival === null ? null : (
    <ArrivalCardFrame place="home">
      <ArrivalCard arrival={arrival} surface="home_card" />
    </ArrivalCardFrame>
  );
});

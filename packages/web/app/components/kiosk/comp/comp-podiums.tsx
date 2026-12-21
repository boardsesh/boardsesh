'use client';

// Results. `CompPodiums`: one podium per division when a category finishes,
// the winner at crowd size over the steps, the next three under them.
// `CompResults`: the whole night, last category first, winners in each division.

import React from 'react';
import type { CompCategoryHeading, CompPodium, CompPodiumPlace } from '@boardsesh/kiosk';
import { useCompFormat } from './use-comp-format';
import styles from './comp-podiums.module.css';

const STEP_CLASS: Record<1 | 2 | 3, string> = {
  1: styles.stepFirst,
  2: styles.stepSecond,
  3: styles.stepThird,
};

function PlaceLine({ place }: { place: CompPodiumPlace }) {
  const format = useCompFormat();
  const grade = format.grade(place.gradeReached)?.primary ?? null;
  return (
    <span className={styles.placeLine}>
      <span className={styles.placeNumber}>{format.plainPlace(place.place, place.sharedPlace)}</span>
      <span className={styles.placeName}>{format.name(place.entrant)}</span>
      {grade ? <span className={styles.placeGrade}>{grade}</span> : null}
    </span>
  );
}

function Step({ place, rank }: { place: CompPodiumPlace | undefined; rank: 1 | 2 | 3 }) {
  const format = useCompFormat();
  const grade = place ? (format.grade(place.gradeReached)?.primary ?? null) : null;
  const stepClass = STEP_CLASS[rank];
  return (
    <div className={styles.stepColumn}>
      {place && rank !== 1 ? (
        <span className={styles.stepWho}>
          <span className={styles.stepName}>{format.name(place.entrant)}</span>
          {grade ? <span className={styles.stepGrade}>{grade}</span> : null}
        </span>
      ) : null}
      <div className={`${styles.step} ${stepClass}`}>
        {place ? format.plainPlace(place.place, place.sharedPlace) : ''}
      </div>
    </div>
  );
}

function Podium({ podium }: { podium: CompPodium }) {
  const format = useCompFormat();
  const [first, second, third] = podium.top;
  const winnerGrade = first ? (format.grade(first.gradeReached)?.primary ?? null) : null;
  return (
    <section className={styles.podium}>
      <h2 className={styles.division}>{podium.divisionName}</h2>
      {first ? (
        <div className={styles.winner}>
          <span className={styles.winnerName}>{format.name(first.entrant)}</span>
          {winnerGrade ? <span className={styles.winnerGrade}>{winnerGrade}</span> : null}
        </div>
      ) : null}
      <div className={styles.steps}>
        <Step place={second} rank={2} />
        <Step place={first} rank={1} />
        <Step place={third} rank={3} />
      </div>
      {podium.rest.length > 0 ? (
        <p className={styles.rest}>
          {podium.rest.map((place) => (
            <PlaceLine key={place.entrant.entrantUuid} place={place} />
          ))}
        </p>
      ) : null}
    </section>
  );
}

export function CompPodiums({ podiums }: { podiums: CompPodium[] }) {
  return (
    <div className={styles.podiums}>
      {podiums.map((podium) => (
        <Podium key={podium.divisionUuid} podium={podium} />
      ))}
    </div>
  );
}

export function CompResults({ results }: { results: { category: CompCategoryHeading; podiums: CompPodium[] }[] }) {
  return (
    <div className={styles.results}>
      {results.map(({ category, podiums }) => (
        <section key={category.categoryUuid} className={styles.resultRow}>
          <h2 className={styles.resultCategory}>
            <span>{category.name}</span>
            <span className={styles.resultAngle}>{`${category.angle}°`}</span>
          </h2>
          {podiums.map((podium) => {
            const [first, ...others] = podium.top;
            return (
              <div key={podium.divisionUuid} className={styles.resultDivision}>
                <span className={styles.resultDivisionName}>{podium.divisionName}</span>
                {first ? <PlaceLine place={first} /> : null}
                {others.length > 0 ? (
                  <span className={styles.resultOthers}>
                    {others.map((place) => (
                      <PlaceLine key={place.entrant.entrantUuid} place={place} />
                    ))}
                  </span>
                ) : null}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

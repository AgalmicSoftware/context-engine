import styles from './CommunityTab.module.scss';
import type { CommunitySessionFilters } from './communitySessionStats';
import { tr } from '../../utilities/i18n/translate';

type RenderCommunitySessionFiltersOptions = {
  filters: CommunitySessionFilters;
  isExpanded: boolean;
  onFilterChange: (key: keyof CommunitySessionFilters, value: string) => void;
  onClear: () => void;
};

export const renderCommunitySessionFilters = ({
  filters,
  isExpanded,
  onFilterChange,
  onClear,
}: RenderCommunitySessionFiltersOptions) => {
  // Stay mounted while collapsed so the toggle's aria-controls always resolves.
  return (
    <div id="ce-community-session-filters" className={styles.sessionFilters} hidden={!isExpanded}>
      <label>
        {tr('Session type')}
        <select value={filters.kind} onChange={(event) => onFilterChange('kind', event.target.value)}>
          <option value="">{tr('All types')}</option>
          <option value="centralized">{tr('Centralized')}</option>
          <option value="decentralized">{tr('Decentralized')}</option>
        </select>
      </label>
      <label>
        {tr('Admin address')}
        <input
          type="search"
          value={filters.adminAddress}
          placeholder={tr('Address or part of an address')}
          onChange={(event) => onFilterChange('adminAddress', event.target.value)}
        />
      </label>
      {(
        [
          [tr('Date created'), 'createdFrom', 'createdTo', tr('Date created from'), tr('Date created through')],
          [tr('Last activity'), 'activityFrom', 'activityTo', tr('Last activity from'), tr('Last activity through')],
        ] as const
      ).map(([legend, from, to, fromLabel, toLabel]) => (
        <fieldset key={from}>
          <legend>{legend}</legend>
          <div className={styles.sessionDateRange}>
            <label>
              {tr('From')}
              <input
                type="date"
                aria-label={fromLabel}
                value={filters[from]}
                max={filters[to] || undefined}
                onChange={(event) => onFilterChange(from, event.target.value)}
              />
            </label>
            <label>
              {tr('Through')}
              <input
                type="date"
                aria-label={toLabel}
                value={filters[to]}
                min={filters[from] || undefined}
                onChange={(event) => onFilterChange(to, event.target.value)}
              />
            </label>
          </div>
        </fieldset>
      ))}
      <p className={styles.sessionFilterHint}>
        {tr(
          'Activity uses recorded session updates. Sessions without recorded dates, such as centralized sessions, stay listed and are marked “date unavailable”.',
        )}
      </p>
      <button type="button" className={styles.sessionClearFilters} onClick={onClear}>
        {tr('Clear filters')}
      </button>
    </div>
  );
};

import type { ReactNode } from 'react';
import { Button } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faExclamationCircle } from '@fortawesome/free-solid-svg-icons';
import styles from './AdminPage.module.scss';
import { tr } from '../../utilities/i18n/translate';

type Props = {
  id: string;
  title: string;
  /** One line on where the thing stands, read without opening the row. */
  status?: ReactNode;
  /** Something to see to; the text says what. */
  notice?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
};

// One row of the Hosting list, with the header the list's older panels have. What it holds stays mounted while
// the row is closed, so a job under way in it, a backup for one, outlasts a look at another row.
const AdminFoldRow = ({ id, title, status = null, notice = '', open, onToggle, children }: Props) => (
  <section className={styles.panel} data-testid={`ce-admin-row-${id}`}>
    <div className={styles.panelHeader}>
      <div className={styles.rowTitle}>
        <div className={styles.panelTitle}>{title}</div>
        {notice ? (
          <FontAwesomeIcon icon={faExclamationCircle} className={styles.rowNotice} title={notice} aria-label={notice} />
        ) : null}
        <span className={styles.rowStatus}>{status}</span>
      </div>
      <Button
        size="sm"
        color="secondary"
        outline
        className={styles.collapseToggle}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`ce-admin-row-${id}-body`}
        aria-label={tr('Toggle {title} section', { title })}
      >
        <FontAwesomeIcon icon={open ? faCaretUp : faCaretDown} />
      </Button>
    </div>
    <div id={`ce-admin-row-${id}-body`} className={styles.rowBody} hidden={!open}>
      {children}
    </div>
  </section>
);

export default AdminFoldRow;

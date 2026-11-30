import styles from './PolisReport.module.scss';
import { tr } from '../../utilities/i18n/translate';

const PolisReportSectionToggleLabel = ({ open }: { open: boolean }) => (
  <>
    {open ? tr('Hide') : tr('Show')}
    {!open ? (
      <span className={styles.showWhenPdf} style={{ marginLeft: '10px', color: 'var(--ce-document-text-muted)' }}>
        {tr('(Omitted)')}
      </span>
    ) : null}
  </>
);

export default PolisReportSectionToggleLabel;

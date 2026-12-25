import { useTranslation } from 'react-i18next';
import type { ClimberReportReason } from '../../lib/user-reports/climber-report-requests';
import { CLIMBER_REPORT_REASONS } from '../../lib/user-reports/report-climber';
import { ReportSheet, type ReportSheetControls } from '../report-problem/ReportSheet';
import { useClimberReportWords } from './use-climber-report-words';

type ReportClimberSheetProps = ReportSheetControls<ClimberReportReason> & { isBlocked: boolean };

/** "What's wrong?" about a climber, and not about one video of theirs. */
export default function ReportClimberSheet(props: ReportClimberSheetProps) {
  const { t } = useTranslation('settings');
  const { reasons } = useClimberReportWords();
  return (
    <ReportSheet
      {...props}
      title={t('reportClimber.title')}
      subject={props.climberName}
      reasons={CLIMBER_REPORT_REASONS.map((value) => ({ value, label: reasons[value] }))}
      sent={t('reportClimber.sent')}
      wasGone={t('block.gone')}
      testID="report-climber"
    />
  );
}

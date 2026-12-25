import { growthApi } from '../../api/growth.js';
import ConfirmDeleteDialog from '../../components/ConfirmDeleteDialog.jsx';
import { t } from '../../i18n/locale.js';

export default function JournalDeleteDialog({ journal, onClose, onDeleted }) {
  return (
    <ConfirmDeleteDialog
      target={journal ? {
        key: journal.id,
        title: t('Xóa bài viết nhật ký?'),
        description: t('Bài viết "{title}" sẽ bị xóa vĩnh viễn và không ai đọc được nữa, kể cả người đang được chia sẻ.', { title: journal.title }),
        run: () => growthApi.deleteJournal(journal.id),
      } : null}
      onClose={onClose}
      onDeleted={() => onDeleted(journal.id)}
    />
  );
}

import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import InitialRouteBoundary from '../ErrorBoundary/InitialRouteBoundary';
import LazyFallback from '../Shared/LazyFallback';
import { PostsPage } from './routeLazyComponents.js';
import { tr } from '../../utilities/i18n/translate';

export const renderPostsRoute = () => (
  <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Posts...')} />}>
    <div data-testid={E2E_TESTIDS.PAGE_POSTS_ROOT}>
      <PostsPage />
    </div>
  </InitialRouteBoundary>
);

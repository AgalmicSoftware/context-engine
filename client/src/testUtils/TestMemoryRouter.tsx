import { MemoryRouter, type MemoryRouterProps } from 'react-router-dom';

export function TestMemoryRouter(props: MemoryRouterProps) {
  return <MemoryRouter {...props} />;
}

import { redirect } from 'next/navigation';
import OpportunityDetail from '@/components/opportunity-detail';
import { isPageAuthenticated } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function OpportunityDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  if (!(await isPageAuthenticated())) {
    redirect('/login');
  }

  const { id } = await props.params;
  return <OpportunityDetail id={id} />;
}

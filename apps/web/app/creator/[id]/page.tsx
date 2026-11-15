import { PublicWorks, type PublicSearch } from "@/components/public-works";
export const dynamic = "force-dynamic";
export default async function CreatorHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PublicSearch>;
}) {
  return (
    <PublicWorks authorId={(await params).id} search={await searchParams} />
  );
}

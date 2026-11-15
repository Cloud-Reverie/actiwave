import { PublicWorks, type PublicSearch } from "@/components/public-works";
export const dynamic = "force-dynamic";
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<PublicSearch>;
}) {
  return <PublicWorks search={await searchParams} />;
}

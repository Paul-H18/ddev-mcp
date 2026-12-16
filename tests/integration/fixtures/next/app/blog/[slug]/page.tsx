export default async function Post({ params }: { params: Promise<{ slug: string }> }) { return <p>{(await params).slug}</p>; }

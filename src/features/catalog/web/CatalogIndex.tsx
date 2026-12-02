type Entry = { id: string; name: string };

export function CatalogIndex({ title, entries, prefix }: { title: string; entries: Entry[]; prefix: string }) {
  return (
    <nav aria-label={title} className="liquid-glass-card h-fit space-y-3 rounded-3xl p-5">
      <h2 className="text-sm font-medium">{title} · {entries.length}</h2>
      {entries.map(entry => (
        <a key={entry.id} href={`#${prefix}-${entry.id}`}
          className="block rounded-lg px-2 py-1.5 text-sm hover:bg-white/10">{entry.name}</a>
      ))}
    </nav>
  );
}

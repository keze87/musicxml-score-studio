/**
 * Lógica pura de filtrado y ordenamiento para la biblioteca de partituras.
 */
import type { SongSummary } from '@/types/music';

export type LibrarySortField = 'updatedAt' | 'lastOpenedAt' | 'title' | 'artist' | 'baseBpm';
export type LibrarySortDirection = 'asc' | 'desc';
export type LibraryAudioFilter = 'all' | 'with-audio' | 'without-audio';

export interface LibraryFilterCriteria {
	query: string;
	instrument: string;
	audioFilter: LibraryAudioFilter;
	onlyFavorites: boolean;
	collectionId: string;
	tag: string;
	sortBy: LibrarySortField;
	sortDir: LibrarySortDirection;
}

export const DEFAULT_LIBRARY_FILTERS: LibraryFilterCriteria = {
	query: '',
	instrument: 'all',
	audioFilter: 'all',
	onlyFavorites: false,
	collectionId: 'all',
	tag: 'all',
	sortBy: 'updatedAt',
	sortDir: 'desc',
};

export function normalizeTags(tags: string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const raw of tags) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(trimmed);
	}
	return result;
}

export function filterAndSortSongs(songs: readonly SongSummary[], criteria: LibraryFilterCriteria): SongSummary[] {
	const q = criteria.query.trim().toLowerCase();

	const filtered = songs.filter((song) => {
		if (criteria.onlyFavorites && !song.favorite) return false;
		if (criteria.audioFilter === 'with-audio' && !song.hasAudio) return false;
		if (criteria.audioFilter === 'without-audio' && song.hasAudio) return false;
		if (criteria.instrument !== 'all' && song.instrument !== criteria.instrument) return false;
		if (criteria.collectionId !== 'all' && !song.collectionIds.includes(criteria.collectionId)) return false;
		if (criteria.tag !== 'all' && !song.tags.includes(criteria.tag)) return false;

		if (q) {
			const matches =
				song.title.toLowerCase().includes(q) ||
				song.artist.toLowerCase().includes(q) ||
				song.instrument.toLowerCase().includes(q) ||
				song.subtitle.toLowerCase().includes(q) ||
				song.tags.some((t) => t.toLowerCase().includes(q));
			if (!matches) return false;
		}
		return true;
	});

	const dir = criteria.sortDir === 'asc' ? 1 : -1;
	return [...filtered].sort((a, b) => {
		let cmp: number;
		switch (criteria.sortBy) {
			case 'title':
				cmp = a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
				break;
			case 'artist':
				cmp = a.artist.localeCompare(b.artist, 'es', { sensitivity: 'base' });
				break;
			case 'baseBpm':
				cmp = a.baseBpm - b.baseBpm;
				break;
			case 'lastOpenedAt':
				cmp = (a.lastOpenedAt ?? 0) - (b.lastOpenedAt ?? 0);
				break;
			case 'updatedAt':
			default:
				cmp = a.updatedAt - b.updatedAt;
				break;
		}
		if (cmp !== 0) return cmp * dir;
		return b.updatedAt - a.updatedAt;
	});
}

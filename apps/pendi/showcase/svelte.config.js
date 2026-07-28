import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: { runes: true },
	// Fully prerendered marketing page — `build/` is plain static files, served
	// by nginx via docker/prod/Dockerfile.static (see README). Cache headers
	// live in docker/prod/static.nginx.conf, not here.
	kit: { adapter: adapter() }
};

export default config;

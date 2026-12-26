import { registerHooks } from 'node:module'
registerHooks({
  resolve(specifier, context, nextResolve) {
    for (const [prefix, directory] of [['@shared/', '../src/shared/'], ['@main/', '../src/main/']]) {
      if (specifier.startsWith(prefix)) {
        const name = specifier.slice(prefix.length)
        const target = new URL(directory + name + (name.endsWith('.ts') ? '' : '.ts'), import.meta.url)
        return nextResolve(target.href, context)
      }
    }
    try { return nextResolve(specifier, context) }
    catch (error) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        try { return nextResolve(specifier + '.ts', context) }
        catch { return nextResolve(specifier + '/index.ts', context) }
      }
      throw error
    }
  }
})

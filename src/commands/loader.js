import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCategoryCommands } from './categoryRouter.js';

export async function loadCommands(client, directory) {
  const categories = await readdir(directory, { withFileTypes: true });
  for (const category of categories) {
    if (!category.isDirectory()) continue;
    const folder = join(directory, category.name);
    const files = (await readdir(folder)).filter(file => file.endsWith('.js')).sort();
    for (const file of files) {
      if (file === 'categoryRouter.js') continue;
      const module = await import(pathToFileURL(join(folder, file)).href);
      const command = module.default;
      if (!command?.data?.name || typeof command.execute !== 'function') {
        throw new Error(`Invalid command module: ${category.name}/${file}`);
      }
      if (client.commands.has(command.data.name)) {
        throw new Error(`Duplicate slash command: ${command.data.name}`);
      }
      client.commands.set(command.data.name, command);
    }
  }
  buildCategoryCommands(client);
}

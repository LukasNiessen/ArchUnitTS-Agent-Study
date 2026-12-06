import { projectFiles } from 'archunit';

describe('architecture', () => {
  it('domain is pure business logic and does not depend on app or infra', async () => {
    const rule = projectFiles('tsconfig.json').inFolder('src/domain/**').shouldNot().dependOnFiles().inFolder('src/{app,infra}/**');
    await expect(rule).toPassAsync();
  }, 60_000);

  it('app talks to adapters only through its ports and does not depend on infra', async () => {
    const rule = projectFiles('tsconfig.json').inFolder('src/app/**').shouldNot().dependOnFiles().inFolder('src/infra/**');
    await expect(rule).toPassAsync();
  }, 60_000);
});

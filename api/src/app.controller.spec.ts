import { AppController } from './app.controller';

describe('AppController', () => {
  it('returns hello message', () => {
    expect(new AppController().getApi()).toEqual({ message: 'Hello API' });
  });
});

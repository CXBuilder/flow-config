import { execFile } from 'child_process';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { join } from 'path';
import { promisify } from 'util';

const PROFILE =
  'arn:aws:connect:us-east-1:111111111111:instance/abc/security-profile/p';

/** Runs the function customers deploy, in a Node.js process of its own: the SDK loads parts that Jest can't */
const RUN = `
  const { handler } = require(process.argv[1]);
  const context = { getRemainingTimeInMillis: () => 600000 };
  handler(JSON.parse(process.argv[2]), context).then((result) =>
    console.log('RESULT ' + JSON.stringify(result))
  );
`;

/**
 * Stands in for Connect. A mock of the client can't show the waiting, because it replaces the part that waits.
 */
describe('throttling', () => {
  let server: Server;
  let requests: string[];

  beforeEach(async () => {
    requests = [];
    server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      // More often than the SDK tries by itself
      const refused = requests.length <= 6;
      response.writeHead(refused ? 429 : 200, {
        'content-type': 'application/json',
        ...(refused && { 'x-amzn-errortype': 'TooManyRequestsException' }),
      });
      response.end(
        JSON.stringify(
          refused
            ? { message: 'Too Many Requests' }
            : { SecurityProfileSummaryList: [{ Name: 'Admin', Arn: PROFILE }] }
        )
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  test('the bundled SecurityProfileProvider waits it out', async () => {
    const event = {
      RequestType: 'Create',
      ResourceType: 'Custom::AllowApplication',
      ResourceProperties: {
        connectInstanceArn:
          'arn:aws:connect:us-east-1:111111111111:instance/abc',
        namespace: 'flow-config',
        permissions: ['ACCESS'],
        securityProfileName: 'Admin',
      },
    };
    const { port } = server.address() as AddressInfo;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        '-e',
        RUN,
        join(__dirname, '../dist/backend/SecurityProfileProvider/index.js'),
        JSON.stringify(event),
      ],
      {
        env: {
          AWS_ENDPOINT_URL: `http://127.0.0.1:${port}`,
          AWS_REGION: 'us-east-1',
          AWS_ACCESS_KEY_ID: 'test',
          AWS_SECRET_ACCESS_KEY: 'test',
        },
      }
    );
    expect(stdout).toContain('RESULT {"PhysicalResourceId":"flow-config"}');
    expect(requests.at(-1)).toMatch(/^POST \/security-profiles\/abc\//);
  }, 30_000);
});

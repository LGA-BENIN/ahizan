import { bootstrap, runMigrations } from '@vendure/core';
import { DataSource } from 'typeorm';
import { config, emailSenderNode } from './vendure-config';

// Apply TypeORM JSON patch to handle corrupted data gracefully
import './typeorm-patch';

let appInstance: any = null;

console.log('Starting migrations...');
runMigrations(config)
    .then(() => bootstrap(config))
    .then(async (app) => {
        appInstance = app;

        // Enable trust proxy for Express behind Nginx reverse proxy (fixes express-rate-limit validation errors)
        try {
            const expressApp = (app.getHttpAdapter() as any).getInstance();
            if (expressApp && typeof expressApp.set === 'function') {
                expressApp.set('trust proxy', 1);
                console.log('Express trust proxy set to 1.');
            }
        } catch (err) {
            console.error('Error setting trust proxy:', err);
        }

        // Tune HTTP server keep-alive timeouts to prevent idle connection dropouts
        try {
            const server = app.getHttpServer();
            if (server) {
                server.keepAliveTimeout = 65000;
                server.headersTimeout = 66000;
                console.log('HTTP Server keepAliveTimeout set to 65000ms.');
            }
        } catch (err) {
            console.error('Error setting keepAliveTimeout:', err);
        }

        // Inject TypeORM connection into our dynamic email sender
        const dataSource = app.get(DataSource);
        emailSenderNode.setDataSource(dataSource);
        console.log('Dynamic Email Sender successfully hooked into DB.');
    })
    .catch(err => {
        console.log(err);
        process.exit(1);
    });

// Graceful shutdown helper
async function gracefulShutdown(signal: string) {
    console.log(`Received signal ${signal}. Shutting down gracefully...`);
    if (appInstance) {
        try {
            await appInstance.close();
            console.log('Vendure application closed successfully.');
        } catch (err) {
            console.error('Error during Vendure application close:', err);
        }
    }
    process.exit(0);
}

process.once('SIGUSR2', () => gracefulShutdown('SIGUSR2'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));
process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));

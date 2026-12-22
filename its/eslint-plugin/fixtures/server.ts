import { formidable } from 'formidable';
import serveStatic from 'serve-static';
import csrf from 'csurf';
const form = formidable({});
const express = require('express');
const app = express();
const helmet = require('helmet');
app.use(
  helmet({ contentSecurityPolicy: false, noSniff: false, referrerPolicy: false, hsts: false }),
);
const csp = require('helmet-csp');
app.use(csp({ directives: {} }));
const cors = require('cors');
app.use(cors());
app.use(serveStatic('public', { dotfiles: 'allow' }));
app.use(require('errorhandler')());
const passport = require('passport');
app.post('/api/login', passport.authenticate('local', { session: true }), function (req, res) {
  res.redirect('/');
});
app.post('/process', function (req, res) {
  res.send('data');
});
const csrfProtection = csrf({ cookie: true });
const httpProxy = require('http-proxy');
httpProxy.createProxyServer({ target: 'http://localhost:9000', xfwd: true });
const knex = require('knex');
const db = knex(config);
db.orderByRaw(col + ' DESC');
const { Signale } = require('signale');
const logger = new Signale();

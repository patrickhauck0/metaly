import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { criarArmazenamento } from './adaptadores/armazenamento-sqlite';
import { urlApi } from './adaptadores/ambiente';
import { criarClienteAuth } from './adaptadores/auth';
import { criarCofreToken } from './adaptadores/cofre-token';
import {
  criarFonteAvisosWebSocket,
  criarObterUrlWsTicket,
  criarTransporteFetch,
  MotorSync,
} from './sync/index';
import { App, type DependenciasApp } from './ui/App';
import './estilos.css';

const cofre = criarCofreToken();
const dependencias: DependenciasApp = {
  auth: criarClienteAuth(),
  cofre,
  abrirMotor: (usuario, token) =>
    MotorSync.criar({
      contaId: usuario.id,
      armazenamento: criarArmazenamento(usuario.id),
      transporte: criarTransporteFetch({
        baseUrl: urlApi(),
        obterToken: async () => (await cofre.ler(usuario.id)) ?? token,
      }),
    }),
  // Avisos em tempo real: cada (re)conexão busca ticket de uso único;
  // o aviso só dispara pull no motor, nunca carrega dados.
  conectarAvisos: (motor, usuario, token) =>
    motor.conectarAvisos(
      criarFonteAvisosWebSocket({
        obterUrl: criarObterUrlWsTicket({
          baseUrl: urlApi(),
          obterToken: async () => (await cofre.ler(usuario.id)) ?? token,
        }),
      }),
    ),
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App dependencias={dependencias} />
  </StrictMode>,
);

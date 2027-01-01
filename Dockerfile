FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY public ./public
COPY sdk ./sdk
COPY mcp ./mcp
COPY bridge ./bridge
ENV PORT=4173 MINDHARBOR_DATA=/data
VOLUME /data
EXPOSE 4173
HEALTHCHECK CMD wget -qO- http://localhost:4173/api/health || exit 1
CMD ["node","server.mjs"]
